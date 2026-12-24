import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { type ExtendedJsonRefusal, toExtendedJson } from '@internal/mongo-value/extended-json';
import { fromExtendedJson } from '@internal/mongo-value/extended-json-reader';
import { blindCast } from '@internal/utils/casts';
import { type StructuredError, structuredError } from '@internal/utils/structured-error';

const STORED_VALUES = 'extendedJson';

type Mapped = (value: unknown, path: string) => unknown;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `node` with each member `mappers` names mapped, as an instance of the same class, or `node` itself when no member changed. */
function mapMembers(
  node: unknown,
  path: string,
  mappers: Readonly<Record<string, Mapped>>,
): unknown {
  if (!isRecord(node)) return node;
  const changes = Object.entries(mappers).flatMap(([key, map]) => {
    if (!Object.hasOwn(node, key)) return [];
    const member = node[key];
    const mapped = map(member, path === '' ? key : `${path}.${key}`);
    return mapped === member ? [] : [[key, mapped] as const];
  });
  if (changes.length === 0) return node;
  const copy: object = Object.create(Object.getPrototypeOf(node));
  return Object.freeze(Object.assign(copy, node, Object.fromEntries(changes)));
}

function eachOf(map: Mapped): Mapped {
  return (items, path) => {
    if (!Array.isArray(items)) return items;
    const mapped = items.map((item: unknown, index) => map(item, `${path}[${index}]`));
    return mapped.some((item, index) => item !== items[index]) ? mapped : items;
  };
}

/** Maps the values of a typed aggregate's syntax tree: what its field filters compare with, and its literals. The reader looks for values nowhere else, so a value in another place that JSON does not hold is refused. */
function typedPipeline(document: Mapped, owner: string): Mapped {
  const plain: Mapped = (value, path) => {
    if (value === undefined) return value;
    const written = toExtendedJson(value);
    if (!written.ok || written.value.converted !== undefined) {
      throw refusalError(owner, path, {
        path: '',
        found:
          'a BSON value in a place where a stage of the typed query builder does not store one',
        fix: 'write the query with rawAggregate(…), which takes a BSON value anywhere',
        extendedJsonKey: false,
      });
    }
    return value;
  };
  const node: Mapped = (value, path) => {
    if (Array.isArray(value)) return eachOf(node)(value, path);
    if (!isRecord(value)) return plain(value, path);
    const { kind } = value;
    if (kind === 'field' || kind === 'literal') return mapMembers(value, path, { value: document });
    const prototype: unknown = Object.getPrototypeOf(value);
    if (typeof kind !== 'string' && prototype !== Object.prototype && prototype !== null) {
      return plain(value, path);
    }
    return mapMembers(
      value,
      path,
      Object.fromEntries(Object.keys(value).map((key) => [key, node])),
    );
  };
  return node;
}

/** Maps every document of an operation, given as the factories build it or as `ops.json` holds it: the one list of the places an operation keeps documents in. */
function mapDocuments<T>(operation: T, document: Mapped): T {
  const typed = typedPipeline(document, ownerOf(operation));
  const dmlCommand: Mapped = (command, path) => {
    const kind = isRecord(command) ? command['kind'] : undefined;
    return typeof kind === 'string' && kind.startsWith('raw')
      ? mapMembers(command, path, {
          filter: document,
          update: document,
          document,
          documents: document,
          pipeline: document,
        })
      : mapMembers(command, path, { pipeline: typed });
  };
  const ddlCommand: Mapped = (command, path) =>
    mapMembers(command, path, { partialFilterExpression: document, validator: document });
  const plan: Mapped = (value, path) => mapMembers(value, path, { command: dmlCommand });
  const checks = eachOf((check, path) => mapMembers(check, path, { source: plan, filter: typed }));
  return blindCast<T, 'mapMembers returns the class it is given, with the same members'>(
    mapMembers(operation, '', {
      precheck: checks,
      execute: eachOf((step, path) => mapMembers(step, path, { command: ddlCommand })),
      run: eachOf(plan),
      postcheck: checks,
      meta: (meta, path) =>
        mapMembers(meta, path, {
          rewrite: (rewrite, at) => mapMembers(rewrite, at, { filter: document, value: document }),
        }),
    }),
  );
}

/** An operation without the `resultShape` of its query plans, which says how a client decodes rows; no migration reads it, so `ops.json` does not hold it. */
function withoutResultShapes<T>(operation: T): T {
  const plan: Mapped = (value) => {
    if (!isRecord(value) || !Object.hasOwn(value, 'resultShape')) return value;
    const { resultShape: _resultShape, ...stored } = value;
    return stored;
  };
  const checks = eachOf((check, path) => mapMembers(check, path, { source: plan }));
  return blindCast<T, 'only an optional member of its query plans is left out'>(
    mapMembers(operation, '', { precheck: checks, run: eachOf(plan), postcheck: checks }),
  );
}

function pathOf(place: string, refusal: Pick<ExtendedJsonRefusal, 'path'>): string {
  return refusal.path === '' ? place : `${place}.${refusal.path}`;
}

function invalidEntry(
  message: string,
  fix: string,
  meta: Readonly<Record<string, unknown>>,
): StructuredError {
  return structuredError('MIGRATION.INVALID_OPERATION_ENTRY', message, { fix, meta });
}

function refusalError(owner: string, place: string, refusal: ExtendedJsonRefusal): StructuredError {
  const path = pathOf(place, refusal);
  return invalidEntry(
    `${owner} holds ${refusal.found} at ${path}.`,
    `In migration.ts, ${refusal.fix}. Then run the file again.`,
    { context: owner, path },
  );
}

/** Whether an operation says that its documents are in stored form. */
function isStored(operation: unknown): boolean {
  if (!isRecord(operation) || operation['values'] === undefined) return false;
  if (operation['values'] === STORED_VALUES) return true;
  throw invalidEntry(
    `${ownerOf(operation)} has the field values with ${JSON.stringify(operation['values'])}, where only "${STORED_VALUES}" has a meaning.`,
    'In migration.ts, leave the field out and pass the operation to storeBsonValues(…). Then run the file again.',
    { context: ownerOf(operation), path: 'values' },
  );
}

function marked<T extends AnyMongoMigrationOperation>(operation: T): T {
  if (isStored(operation)) return operation;
  const { id, label, operationClass, ...rest } = operation;
  return blindCast<T, 'the operation with its marker, which both kinds of operation have'>({
    id,
    label,
    operationClass,
    values: STORED_VALUES,
    ...rest,
  });
}

/**
 * Puts the documents a factory is given in the form `ops.json` stores, before the factory builds the operation from them, so that the operation's id, label and checks come from what is stored.
 */
export interface DocumentStore {
  /** `document` in stored form; `place` is the argument it comes from, for a refusal. */
  store<T>(place: string, document: T): T;
  /** The operation built from the stored documents, with the marker when one of them needs it. */
  finish<T extends AnyMongoMigrationOperation>(operation: T): T;
}

/** `owner` names the factory's call in a refusal, such as `deleteDocuments of collection users`. */
export function createDocumentStore(owner: string): DocumentStore {
  let holdsExtendedJson = false;
  return {
    store<T>(place: string, document: T): T {
      const written = toExtendedJson(document);
      if (!written.ok) throw refusalError(owner, place, written.failure);
      holdsExtendedJson ||= written.value.holdsExtendedJson;
      return blindCast<T, 'a stored document has the shape of the document it stores'>(
        written.value.json,
      );
    },
    finish: (operation) => (holdsExtendedJson ? marked(operation) : operation),
  };
}

function ownerOf(operation: unknown, position?: number): string {
  const id = isRecord(operation) ? operation['id'] : undefined;
  const named = typeof id === 'string' ? `Operation "${id}"` : 'An operation';
  return position === undefined ? named : `${named} (number ${position + 1} of the migration)`;
}

/** What to do about a document that looks stored in an operation that does not say so. */
function lostMarkerFix(refusal: ExtendedJsonRefusal): ExtendedJsonRefusal {
  return refusal.extendedJsonKey
    ? {
        ...refusal,
        fix: `${refusal.fix}, or, if you copied the document from another operation, copy that operation's "values" field too`,
      }
    : refusal;
}

/**
 * Returns a MongoDB operation with its BSON values in the form `ops.json` stores them, which every operation factory does by itself. Use it for an operation you assemble, or change after a factory made it. What is already in stored form stays as it is.
 */
export function storeBsonValues<T extends AnyMongoMigrationOperation>(operation: T): T {
  const mayBeStored = isStored(operation);
  let holdsExtendedJson = false;
  const stored = mapDocuments(operation, (document, place) => {
    const written = toExtendedJson(document, { mayBeStored });
    if (!written.ok) {
      const refusal = mayBeStored ? written.failure : lostMarkerFix(written.failure);
      throw refusalError(ownerOf(operation), place, refusal);
    }
    holdsExtendedJson ||= written.value.holdsExtendedJson;
    return written.value.json;
  });
  const written = withoutResultShapes(stored);
  return holdsExtendedJson ? marked(written) : written;
}

/** An operation of a `migration.ts` as `ops.json` stores it. Refuses one that would lose a value on its way there. */
export function checkedStoredOperation<T>(operation: T, position: number): T {
  const mayBeStored = isStored(operation);
  const owner = ownerOf(operation, position);
  mapDocuments(operation, (document, place) => {
    const written = toExtendedJson(document, { mayBeStored });
    if (!written.ok) {
      const refusal = mayBeStored ? written.failure : lostMarkerFix(written.failure);
      throw refusalError(owner, place, refusal);
    }
    const { converted } = written.value;
    if (converted !== undefined) {
      const path = pathOf(place, { path: converted });
      throw invalidEntry(
        `${owner} holds a value JSON cannot hold at ${path}, so ops.json would lose it.`,
        'In migration.ts, pass the operation to storeBsonValues(…), which is exported beside the operation factories, and run the file again.',
        { context: owner, path },
      );
    }
    return document;
  });
  return withoutResultShapes(operation);
}

/** Reads an operation as `ops.json` holds it, or as a factory returns it: its documents with their BSON values, and no marker. */
export function readBsonValues<T>(operation: T): T {
  if (!isRecord(operation) || operation['values'] === undefined) return operation;
  const { values, ...unmarked } = operation;
  const refused = (at: string, message: string) =>
    structuredError('MIGRATION.INVALID_OPERATION_ENTRY', message, {
      meta: { context: 'migration operation', at: [at] },
    });
  if (values !== STORED_VALUES) {
    throw refused(
      'values',
      `Invalid migration operation: values must be "${STORED_VALUES}" (was ${JSON.stringify(values)})`,
    );
  }
  return blindCast<T, 'the operation without its optional marker'>(
    mapDocuments(unmarked, (document, place) => {
      const read = fromExtendedJson(document);
      if (!read.ok) {
        throw refused(
          pathOf(place, read.failure),
          `Invalid document: it holds ${read.failure.found}`,
        );
      }
      return read.value;
    }),
  );
}
