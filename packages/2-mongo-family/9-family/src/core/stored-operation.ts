import { rawCommandOf } from '@internal/mongo-lowering/raw-command';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import {
  type AnyMongoCommand,
  MongoFieldFilter,
  type RawMongoCommand,
} from '@internal/mongo-query-ast/execution';
import { bsonClassTag, isMongoPreparedParamRef, MongoParamRef } from '@internal/mongo-value';
import {
  type BsonLibrary,
  type ExtendedJsonRefusal,
  type ExtendedJsonWritten,
  fromExtendedJson,
  toExtendedJson,
} from '@internal/mongo-value/extended-json';
import { blindCast } from '@internal/utils/casts';
import { type StructuredError, structuredError } from '@internal/utils/structured-error';

const EXTENDED_JSON = 'extendedJson';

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
  // Defined, not assigned: an assigned `__proto__` key would set the prototype.
  return Object.freeze(
    Object.create(Object.getPrototypeOf(node), {
      ...Object.getOwnPropertyDescriptors(node),
      ...Object.getOwnPropertyDescriptors(Object.fromEntries(changes)),
    }),
  );
}

function isPlainRecord(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function eachOf(map: Mapped): Mapped {
  return (items, path) => {
    if (!Array.isArray(items)) return items;
    const mapped = items.map((item: unknown, index) => map(item, `${path}[${index}]`));
    return mapped.some((item, index) => item !== items[index]) ? mapped : items;
  };
}

/** Maps the values of a filter expression, which a check has as its filter: what its field filters compare with, and its literals. */
function filterExpression(document: Mapped): Mapped {
  const node: Mapped = (value, path) => {
    if (Array.isArray(value)) return eachOf(node)(value, path);
    if (!isRecord(value)) return value;
    const { kind } = value;
    if (kind === 'field' || kind === 'literal') return mapMembers(value, path, { value: document });
    if (isChangedByJson(value)) return value;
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
  const filter = filterExpression(document);
  const dmlCommand: Mapped = (command, path) =>
    mapMembers(command, path, {
      filter: document,
      update: document,
      document,
      documents: document,
      pipeline: document,
    });
  const ddlCommand: Mapped = (command, path) =>
    mapMembers(command, path, { partialFilterExpression: document, validator: document });
  const plan: Mapped = (value, path) => mapMembers(value, path, { command: dmlCommand });
  const checks = eachOf((check, path) => mapMembers(check, path, { source: plan, filter }));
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

function isRawKind(kind: unknown): kind is RawMongoCommand['kind'] {
  return typeof kind === 'string' && kind.startsWith('raw');
}

/** Whether a query's command is one the query builder made, and not a copy of its members, which has lost the class that lowers it. */
function isBuilderCommand(command: unknown): command is AnyMongoCommand {
  return isRecord(command) && !isPlainRecord(command) && typeof command['kind'] === 'string';
}

function isRegularExpression(value: unknown): boolean {
  return value instanceof RegExp || (isRecord(value) && bsonClassTag(value) === 'BSONRegExp');
}

/** The filters of a syntax tree that compare a field with a regular expression for equality. A document in the tree can contain itself, which is refused later with its path, so each object is `visited` once. */
function regularExpressionEqualities(
  node: unknown,
  visited: Set<object> = new Set(),
): readonly MongoFieldFilter[] {
  if (node instanceof MongoFieldFilter) {
    const isEquality = node.op === '$eq' || node.op === '$ne';
    return isEquality && isRegularExpression(node.value) ? [node] : [];
  }
  if (typeof node !== 'object' || node === null || visited.has(node)) return [];
  visited.add(node);
  if (isChangedByJson(node)) return [];
  return Object.values(node).flatMap((member) => regularExpressionEqualities(member, visited));
}

/** Refuses `f.state.eq(/^op/)`: MongoDB takes `$eq` with a regular expression for the stored expression itself, so the query would match no text, and `$ne` would match every one. */
function refuseRegularExpressionEquality(
  command: AnyMongoCommand,
  owner: string,
  path: string,
): void {
  const [filter] = regularExpressionEqualities(command);
  if (filter === undefined) return;
  const [method, instead] = filter.op === '$eq' ? ['eq', 'in'] : ['ne', 'nin'];
  const field = /^[A-Za-z_][A-Za-z0-9_]*$/.test(filter.field)
    ? `f.${filter.field}`
    : `f.rawPath(${JSON.stringify(filter.field)})`;
  const expression = filter.value instanceof RegExp ? String(filter.value) : 'new BSONRegExp(…)';
  throw refusalError(owner, path, {
    path: '',
    found: `${field}.${method}(${expression}), which compares with the regular expression itself and not with the text it matches`,
    fix: `write ${field}.${instead}([${expression}])`,
    kind: 'other',
  });
}

/**
 * An operation whose queries are as `ops.json` stores them. A query of the query builder becomes the raw command it stands for, so that applying it compiles nothing. Its `resultShape` is left out: it says how a client decodes rows, and no migration reads it.
 */
function withStoredQueries<T>(operation: T, owner: string): T {
  const command: Mapped = (value, path) => {
    if (isRecord(value) && isRawKind(value['kind'])) return value;
    if (isBuilderCommand(value)) {
      refuseRegularExpressionEquality(value, owner, path);
      return rawCommandOf(value);
    }
    throw refusalError(owner, path, {
      path: '',
      found: 'something other than a command, such as a copy of one the query builder made',
      fix: 'pass the query as the query builder made it, or write it with rawUpdateMany(…) or rawAggregate(…)',
      kind: 'other',
    });
  };
  const plan: Mapped = (value, path) => {
    if (!isRecord(value) || !Object.hasOwn(value, 'resultShape')) {
      return mapMembers(value, path, { command });
    }
    const { resultShape: _resultShape, ...stored } = value;
    return mapMembers(stored, path, { command });
  };
  const checks = eachOf((check, path) => mapMembers(check, path, { source: plan }));
  return blindCast<T, 'its queries keep their meaning, and lose only an optional member'>(
    mapMembers(operation, '', { precheck: checks, run: eachOf(plan), postcheck: checks }),
  );
}

const FILTER_IMPORT = 'import the class from "@prisma/orm-mongo/query-ast/execution"';

const CHECK_FILTER_KINDS: ReadonlySet<unknown> = new Set(['and', 'exists', 'field', 'not', 'or']);

/** The path of the first part of a check's filter that the reader of `ops.json` does not know, if it has one. */
function unreadableFilter(filter: unknown, path: string): string | undefined {
  if (!isRecord(filter) || !CHECK_FILTER_KINDS.has(filter['kind'])) return path;
  const { exprs, expr } = filter;
  const inner = Array.isArray(exprs)
    ? exprs.map((each: unknown, index) => [each, `${path}.exprs[${index}]`] as const)
    : filter['kind'] === 'not'
      ? [[expr, `${path}.expr`] as const]
      : [];
  for (const [each, at] of inner) {
    const unreadable = unreadableFilter(each, at);
    if (unreadable !== undefined) return unreadable;
  }
  return undefined;
}

/** Refuses a check whose filter `db migrate` could not read. */
function refuseUnreadableFilters(operation: unknown, owner: string): void {
  if (!isRecord(operation)) return;
  for (const phase of ['precheck', 'postcheck']) {
    const checks = operation[phase];
    if (!Array.isArray(checks)) continue;
    for (const [index, check] of checks.entries()) {
      const filter: unknown = isRecord(check) ? check['filter'] : undefined;
      const path = unreadableFilter(filter, `${phase}[${index}].filter`);
      if (path === undefined) continue;
      const readsDocuments = isRecord(check) && Object.hasOwn(Object(check['source']), 'command');
      throw refusalError(owner, path, {
        path: '',
        found:
          filter === undefined
            ? 'a check without a filter'
            : 'a filter that a check cannot evaluate',
        fix: readsDocuments
          ? `${filter === undefined ? '' : "put the condition in the $match of the check's query, where MongoDB evaluates it, and "}write MongoExistsExpr.exists("_id") as the filter, which every document matches (${FILTER_IMPORT}). The check of a dataTransform has that filter when you leave it out`
          : `write a filter that compares a field, such as MongoFieldFilter.eq("name", "email_1") (${FILTER_IMPORT})`,
        kind: 'other',
      });
    }
  }
}

/** Whether an object is a value, and not a part of the operation: `JSON.stringify` writes something else for it than its own members, or it waits for a codec. */
function isChangedByJson(value: object): boolean {
  return (
    typeof Reflect.get(value, 'toJSON') === 'function' ||
    bsonClassTag(value) !== undefined ||
    value instanceof RegExp ||
    value instanceof Map ||
    value instanceof Set ||
    value instanceof MongoParamRef ||
    isMongoPreparedParamRef(value) ||
    ArrayBuffer.isView(value)
  );
}

/** Whether a document has a key of Extended JSON: the converter is asked about its keys alone. */
function hasExtendedJsonKey(document: object): boolean {
  const keys = toExtendedJson(Object.fromEntries(Object.keys(document).map((key) => [key, null])));
  return !keys.ok && keys.failure.kind === 'extendedJsonKey';
}

/** The path of the first value that is a mistake outside a document: one `JSON.stringify` drops or changes, or Extended JSON written by hand. A member that is `undefined` is left out, as an optional member of a command is. */
function misplacedValue(value: unknown, path: string): string | undefined {
  switch (typeof value) {
    case 'string':
    case 'boolean':
    case 'undefined':
      return undefined;
    case 'number':
      return Number.isFinite(value) && !Object.is(value, -0) ? undefined : path;
    case 'object':
      break;
    default:
      return path;
  }
  if (value === null) return undefined;
  if (isChangedByJson(value)) return path;
  if (Array.isArray(value)) {
    for (const [index, entry] of value.entries()) {
      const at = `${path}[${index}]`;
      const lost = entry === undefined ? at : misplacedValue(entry, at);
      if (lost !== undefined) return lost;
    }
    return undefined;
  }
  if (hasExtendedJsonKey(value)) return path;
  for (const [key, entry] of Object.entries(value)) {
    const lost = misplacedValue(entry, path === '' ? key : `${path}.${key}`);
    if (lost !== undefined) return lost;
  }
  return undefined;
}

/** Refuses a BSON value outside the documents of an operation, where the reader looks for none and JSON would lose it. */
function refuseValuesElsewhere(operation: unknown, owner: string): void {
  const lost = misplacedValue(
    mapDocuments(operation, () => null),
    '',
  );
  if (lost === undefined) return;
  throw refusalError(owner, lost, {
    path: '',
    kind: 'other',
    found: 'a value JSON cannot hold, or Extended JSON, outside the documents of the operation',
    fix: 'leave it out, or write it as text',
  });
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

function fixOf(place: string, refusal: ExtendedJsonRefusal): string {
  if (refusal.kind === 'fieldName') {
    return 'In the contract, give the field another stored name (@map in a Prisma schema), emit the contract, and run the command again. If you wrote the validator in migration.ts, change the name there.';
  }
  const isWholeFilter =
    refusal.kind === 'undefined' && refusal.path === '' && /(?:^|\.)filter$/.test(place);
  const instead = isWholeFilter
    ? `${refusal.fix}. If you mean every document, leave the filter of a factory out where it is optional, or pass {}`
    : refusal.fix;
  return `In migration.ts, ${instead}. Then run the file again.`;
}

/** `owner` names the operation or the factory's call inside a sentence. */
function refusalError(owner: string, place: string, refusal: ExtendedJsonRefusal): StructuredError {
  const path = pathOf(place, refusal);
  const sentence = `${owner} holds ${refusal.found}.`;
  const message =
    path === ''
      ? `${sentence.slice(0, 1).toUpperCase()}${sentence.slice(1)}`
      : `At ${path}, ${sentence}`;
  return invalidEntry(message, fixOf(place, refusal), {
    context: owner,
    path,
  });
}

/** Whether an operation says that its documents are in stored form. */
function isStored(operation: unknown): boolean {
  if (!isRecord(operation) || operation['valueFormat'] === undefined) return false;
  if (operation['valueFormat'] === EXTENDED_JSON) return true;
  throw invalidEntry(
    `The field valueFormat of ${ownerOf(operation)} is ${JSON.stringify(operation['valueFormat'])}, where only "${EXTENDED_JSON}" has a meaning.`,
    'In migration.ts, leave the field out and pass the operation to encodeBsonValues(…). Then run the file again.',
    { context: ownerOf(operation), path: 'valueFormat' },
  );
}

function marked<T extends AnyMongoMigrationOperation>(operation: T): T {
  if (isStored(operation)) return operation;
  const { id, label, operationClass, valueFormat: _unset, ...rest } = operation;
  return blindCast<T, 'the operation with its marker, which both kinds of operation have'>({
    id,
    label,
    operationClass,
    valueFormat: EXTENDED_JSON,
    ...rest,
  });
}

function encodedAt(
  owner: string,
  place: string,
  document: unknown,
  refused: (refusal: ExtendedJsonRefusal) => ExtendedJsonRefusal,
  mayBeStored: boolean,
): ExtendedJsonWritten {
  if (/(?:^|\.)filter$/.test(place) && document !== undefined && !isPlainRecord(document)) {
    throw refusalError(owner, place, {
      path: '',
      found: document === null ? 'null, which is not a document' : 'a value that is not a document',
      fix: 'pass a document as the filter, such as { status: "old" }',
      kind: 'other',
    });
  }
  const written = toExtendedJson(document, { mayBeStored });
  if (!written.ok) throw refusalError(owner, place, refused(written.failure));
  return written.value;
}

/**
 * Encodes the documents a factory is given as `ops.json` stores them, before the factory builds the operation from them, so that the operation's id, label and checks come from what is stored.
 */
export interface DocumentEncoder {
  /** `document` in stored form; `place` is the argument it comes from, for a refusal. */
  encode<T>(place: string, document: T): T;
  /** The operation built from the encoded documents, with the field `valueFormat` when one of them needs it. */
  finish<T extends AnyMongoMigrationOperation>(operation: T): T;
}

/** `owner` names the factory's call in a refusal, such as `deleteDocuments of collection users`. */
export function createDocumentEncoder(owner: string): DocumentEncoder {
  let holdsExtendedJson = false;
  return {
    encode<T>(place: string, document: T): T {
      const written = encodedAt(owner, place, document, (refusal) => refusal, false);
      holdsExtendedJson ||= written.holdsExtendedJson;
      return blindCast<T, 'an encoded document has the shape of the document it stores'>(
        written.json,
      );
    },
    finish: (operation) => (holdsExtendedJson ? marked(operation) : operation),
  };
}

function ownerOf(operation: unknown, position?: number): string {
  const id = isRecord(operation) ? operation['id'] : undefined;
  const named = typeof id === 'string' ? `operation "${id}"` : 'an operation';
  return position === undefined ? named : `${named} (number ${position + 1} of the migration)`;
}

/** What to do about a document that looks stored in an operation that does not say so. */
function lostMarkerFix(refusal: ExtendedJsonRefusal): ExtendedJsonRefusal {
  return refusal.kind === 'extendedJsonKey'
    ? {
        ...refusal,
        fix: `${refusal.fix}, or, if you copied the document from another operation, copy that operation's "valueFormat" field too`,
      }
    : refusal;
}

/** Lowers the queries of `operation`, and maps its documents with what `toExtendedJson` makes of each, or refuses it. */
function encodeDocuments<T>(
  operation: T,
  owner: string,
  use: (written: ExtendedJsonWritten, document: unknown, place: string) => unknown,
): T {
  const mayBeStored = isStored(operation);
  const refused = mayBeStored ? (refusal: ExtendedJsonRefusal) => refusal : lostMarkerFix;
  refuseUnreadableFilters(operation, owner);
  const encoded = mapDocuments(withStoredQueries(operation, owner), (document, place) =>
    use(encodedAt(owner, place, document, refused, mayBeStored), document, place),
  );
  refuseValuesElsewhere(encoded, owner);
  return encoded;
}

/**
 * Returns a MongoDB operation as `ops.json` stores it, which every operation factory does by itself: its BSON values in stored form, and a query of the query builder as the raw command it stands for. Use it for an operation you assemble, or change after a factory made it. The result is a promise, which `operations` takes as it is. What is already in stored form stays as it is. It writes nothing to a database.
 */
export function encodeBsonValues<T extends AnyMongoMigrationOperation>(operation: T): Promise<T> {
  const stored = storedOperation(operation);
  // Another operation can throw before anything awaits this one, and Node would then report two errors.
  stored.catch(() => undefined);
  return stored;
}

async function storedOperation<T extends AnyMongoMigrationOperation>(operation: T): Promise<T> {
  let holdsExtendedJson = false;
  const encoded = encodeDocuments(operation, ownerOf(operation), (written) => {
    holdsExtendedJson ||= written.holdsExtendedJson;
    return written.json;
  });
  return holdsExtendedJson ? marked(encoded) : encoded;
}

const CHANGE_A_PROMISED_OPERATION =
  "In migration.ts, dataTransform(…) and encodeBsonValues(…) return a promise, so a spread or an assignment doesn't reach the operation. Write dataTransform(…).then((operation) => ({ ...operation, label: 'Mine' })) to change it. Then run the file again.";

const OPERATION_MEMBERS = [
  'id',
  'label',
  'operationClass',
  'valueFormat',
  'name',
  'invariantId',
  'meta',
  'precheck',
  'execute',
  'run',
  'postcheck',
];

/** Refuses the promise of an operation that has a member of an operation set on it, such as a label, which would be lost. */
export function refuseChangedPromise(promise: object, position: number): void {
  const changed = OPERATION_MEMBERS.find((member) => Object.hasOwn(promise, member));
  if (changed === undefined) return;
  throw invalidEntry(
    `Entry ${position + 1} of the migration's operations is a promise with the member "${changed}" set on it, which the operation would not get.`,
    CHANGE_A_PROMISED_OPERATION,
    { context: 'operations', path: changed },
  );
}

/** An operation of a `migration.ts` as `ops.json` stores it. Refuses one that would lose a value on its way there. */
export function checkedStoredOperation<T>(operation: T, position: number): T {
  if (isRecord(operation) && typeof operation['id'] !== 'string') {
    throw invalidEntry(
      `Entry ${position + 1} of the migration's operations is not an operation: it has no id.`,
      CHANGE_A_PROMISED_OPERATION,
      { context: 'operations', path: 'id' },
    );
  }
  const owner = ownerOf(operation, position);
  return encodeDocuments(operation, owner, ({ converted }, document, place) => {
    if (converted === undefined) return document;
    const path = pathOf(place, { path: converted });
    throw invalidEntry(
      `At ${path}, ${owner} holds a value JSON cannot hold, so ops.json would lose it.`,
      'In migration.ts, pass the operation to encodeBsonValues(…), which is exported beside the operation factories, and run the file again.',
      { context: owner, path },
    );
  });
}

/** Whether the documents of an operation, as a factory returns it or as `ops.json` holds it, are in stored form. */
export function hasStoredValues(operation: object): boolean {
  return Reflect.get(operation, 'valueFormat') === EXTENDED_JSON;
}

/**
 * Turns an operation as `ops.json` holds it, or as a factory returns it, back into one with its BSON values and no field `valueFormat`. The caller passes the BSON library that builds the values, so this package loads none.
 */
export function decodeBsonValues<T>(operation: T, bson: BsonLibrary): T {
  if (!isRecord(operation) || operation['valueFormat'] === undefined) return operation;
  const { valueFormat, ...unmarked } = operation;
  const refused = (at: string, message: string) =>
    structuredError('MIGRATION.INVALID_OPERATION_ENTRY', message, {
      meta: { context: 'migration operation', at: [at] },
    });
  if (valueFormat !== EXTENDED_JSON) {
    throw refused(
      'valueFormat',
      `Invalid migration operation: valueFormat must be "${EXTENDED_JSON}" (was ${JSON.stringify(valueFormat)})`,
    );
  }
  return blindCast<T, 'the operation without its optional marker'>(
    mapDocuments(unmarked, (document, place) => {
      const read = fromExtendedJson(document, bson);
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
