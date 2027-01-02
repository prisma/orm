import { rawCommandOf } from '@internal/mongo-lowering/raw-command';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import type { AnyMongoCommand, RawMongoCommand } from '@internal/mongo-query-ast/execution';
import { type BsonLibrary, bsonClassTag } from '@internal/mongo-value';
import {
  type ExtendedJsonRefusal,
  type ExtendedJsonWritten,
  fromExtendedJson,
  toExtendedJson,
} from '@internal/mongo-value/extended-json';
import { blindCast } from '@internal/utils/casts';
import {
  type NextAction,
  type StructuredError,
  structuredError,
} from '@internal/utils/structured-error';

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

/** Maps the values in the `filter` of a check, which `ops.json` holds as a syntax tree: what each field filter compares with, and each literal. */
function eachValueOfFilter(document: Mapped): Mapped {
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
  const filter = eachValueOfFilter(document);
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

/** Whether the query builder made this command, which is not a raw one. A spread or JSON copy has the same members but not the class, so it can't be turned into a raw command. */
function isBuilderCommand(command: unknown): command is AnyMongoCommand {
  if (!isRecord(command) || isPlainRecord(command)) return false;
  return typeof command['kind'] === 'string' && !isRawKind(command['kind']);
}

/**
 * An operation whose queries are as `ops.json` stores them. A query of the query builder becomes the raw command it stands for, so that applying it compiles nothing. Its `resultShape` is left out: it says how a client decodes rows, and no migration reads it.
 */
function withStoredQueries<T>(operation: T, owner: string): T {
  const command: Mapped = (value, path) => {
    if (isRecord(value) && isRawKind(value['kind'])) return value;
    if (isBuilderCommand(value)) return rawCommandOf(value);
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

/** Whether `JSON.stringify` writes something else for an object than its own members. */
function isChangedByJson(value: object): boolean {
  return (
    typeof Reflect.get(value, 'toJSON') === 'function' ||
    bsonClassTag(value) !== undefined ||
    value instanceof RegExp ||
    value instanceof Map ||
    value instanceof Set ||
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

/** What to do about a refusal, as prose and as steps. */
interface Advice {
  readonly fix: string;
  readonly nextActions: readonly NextAction[];
}

function invalidEntry(
  message: string,
  advice: Advice,
  meta: Readonly<Record<string, unknown>>,
): StructuredError {
  return structuredError('MIGRATION.INVALID_OPERATION_ENTRY', message, { ...advice, meta });
}

const GO_AROUND =
  'If a database has applied it, leave its files as they are, and write a new migration that goes around it';

const CORRECT = 'If no database has applied this migration, correct it: in migration.ts, ';

const AFTER_CORRECTION: readonly NextAction[] = [
  {
    kind: 'run-command',
    label: 'Run the file again',
    command: 'node <migration folder>/migration.ts',
  },
  { kind: 'user-choice', label: GO_AROUND },
  {
    kind: 'open-url',
    label: 'The steps for going around a migration',
    url: 'https://www.prisma.io/docs/orm/reference/error-reference/MIGRATION.INVALID_OPERATION_ENTRY',
  },
];

function changeMigrationTs(change: string): Advice {
  return {
    fix: `${CORRECT}${change}. Then run the file again. ${GO_AROUND}.`,
    nextActions: [{ kind: 'edit-file', label: `${CORRECT}${change}` }, ...AFTER_CORRECTION],
  };
}

const EMIT_CONTRACT: NextAction = {
  kind: 'run-command',
  label: 'Emit the contract, and then run the command again',
  command: '{bin} contract emit',
};

const CONTRACT_FILTER =
  'If this is the filter of an index in your contract, write it there without such a value, or take the index out: a contract cannot hold the value yet';

/** The planner gives `createIndex` the filter of an index in the contract, which can hold Extended JSON but not the value it means. */
function changeIndexFilter(change: string): Advice {
  const inMigration = changeMigrationTs(change);
  return {
    fix: `${CONTRACT_FILTER}. Then emit the contract, and run the command again. If you wrote the filter in migration.ts instead: ${inMigration.fix}`,
    nextActions: [
      { kind: 'edit-file', label: CONTRACT_FILTER },
      EMIT_CONTRACT,
      ...inMigration.nextActions,
    ],
  };
}

const ONLY_THIS_INDEX = 'Let taking this index out be the only change of the contract, and emit it';

const DROP_IN_MONGOSH =
  'If your project has no migrations, drop the index in mongosh, and run db update again';

const DROP_BY_NAME =
  'In its migration.ts, return [{ ...dropIndex(collection, keys, { name }), precheck: [] }], without the filter';

/** For an index an earlier release made with a filter that is refused now. The check before the drop compares the filter, so it has to go, too. */
function dropByHand(change: string): Advice {
  const inMigration = changeMigrationTs(change);
  return {
    fix: `${DROP_IN_MONGOSH}. Otherwise write the drop of this index by hand. ${ONLY_THIS_INDEX}. Run migration new, from the contract that still has the index. ${DROP_BY_NAME}, run the file, and then run db migrate. If you wrote this dropIndex in migration.ts yourself: ${inMigration.fix}`,
    nextActions: [
      { kind: 'user-choice', label: DROP_IN_MONGOSH },
      { kind: 'edit-file', label: `Otherwise write the drop by hand. ${ONLY_THIS_INDEX}` },
      {
        kind: 'run-command',
        label: 'Write an empty migration from the contract that still has the index',
        command: '{bin} migration new --from <contract> --name drop-index',
      },
      { kind: 'edit-file', label: DROP_BY_NAME },
      {
        kind: 'run-command',
        label: 'Run the file',
        command: 'node <migration folder>/migration.ts',
      },
      { kind: 'run-command', label: 'Apply the migration', command: '{bin} db migrate' },
      {
        kind: 'user-choice',
        label: 'If you wrote this dropIndex in migration.ts yourself, take these steps instead',
      },
      ...inMigration.nextActions,
    ],
  };
}

const RENAME_IN_VALIDATOR =
  'Or, if you wrote the validator in migration.ts, and no database has applied that migration, change the name there';

const RENAME_FIELD: Advice = {
  fix: `In the contract, give the field another stored name (@map in a Prisma schema), emit the contract, and run the command again. Prisma does not move the values stored under the old name. ${RENAME_IN_VALIDATOR}, and run the file again. ${GO_AROUND}.`,
  nextActions: [
    {
      kind: 'edit-file',
      label: 'In the contract, give the field another stored name (@map in a Prisma schema)',
      reason: 'Prisma does not move the values stored under the old name.',
    },
    EMIT_CONTRACT,
    { kind: 'edit-file', label: RENAME_IN_VALIDATOR },
    ...AFTER_CORRECTION,
  ],
};

function adviceOn(owner: string, place: string, refusal: ExtendedJsonRefusal): Advice {
  if (refusal.kind === 'fieldName') return RENAME_FIELD;
  if (refusal.kind === 'extendedJsonKey' && place === 'partialFilterExpression') {
    return owner.startsWith('dropIndex ')
      ? dropByHand(refusal.fix)
      : changeIndexFilter(refusal.fix);
  }
  const isWholeFilter =
    refusal.kind === 'undefined' && refusal.path === '' && /(?:^|\.)filter$/.test(place);
  const instead = isWholeFilter
    ? `${refusal.fix}. If you mean every document, leave the filter of a factory out where it is optional, or pass {}`
    : refusal.fix;
  return changeMigrationTs(instead);
}

/** `owner` names the operation or the factory's call inside a sentence. */
function refusalError(owner: string, place: string, refusal: ExtendedJsonRefusal): StructuredError {
  const path = pathOf(place, refusal);
  const sentence = `${owner} holds ${refusal.found}.`;
  const message =
    path === ''
      ? `${sentence.slice(0, 1).toUpperCase()}${sentence.slice(1)}`
      : `At ${path}, ${sentence}`;
  return invalidEntry(message, adviceOn(owner, place, refusal), {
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
    changeMigrationTs('leave the field out and pass the operation to encodeBsonValues(…)'),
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

/** Lowers the queries of `operation`, then replaces each document with what `use` returns for its Extended JSON. Throws if a document can't be stored. */
function encodeDocuments<T>(
  operation: T,
  owner: string,
  use: (written: ExtendedJsonWritten, document: unknown, place: string) => unknown,
): T {
  const mayBeStored = isStored(operation);
  const refused = mayBeStored ? (refusal: ExtendedJsonRefusal) => refusal : lostMarkerFix;
  const encoded = mapDocuments(withStoredQueries(operation, owner), (document, place) =>
    use(encodedAt(owner, place, document, refused, mayBeStored), document, place),
  );
  refuseValuesElsewhere(encoded, owner);
  return encoded;
}

/**
 * Returns a MongoDB operation as `ops.json` stores it, which every operation factory does by itself: its BSON values in stored form, and a query of the query builder as the raw command it stands for. Use it for an operation you assemble, or change after a factory made it. What is already in stored form stays as it is. It writes nothing to a database.
 */
export function encodeBsonValues<T extends AnyMongoMigrationOperation>(operation: T): T {
  let holdsExtendedJson = false;
  const encoded = encodeDocuments(operation, ownerOf(operation), (written) => {
    holdsExtendedJson ||= written.holdsExtendedJson;
    return written.json;
  });
  return holdsExtendedJson ? marked(encoded) : encoded;
}

/** An operation of a `migration.ts` as `ops.json` stores it. Refuses one that would lose a value on its way there. */
export function checkedStoredOperation<T>(operation: T, position: number): T {
  const owner = ownerOf(operation, position);
  return encodeDocuments(operation, owner, ({ converted }, document, place) => {
    if (converted === undefined) return document;
    const path = pathOf(place, { path: converted });
    throw invalidEntry(
      `At ${path}, ${owner} holds a value JSON cannot hold, so ops.json would lose it.`,
      changeMigrationTs(
        'pass the operation to encodeBsonValues(…), which is exported beside the operation factories',
      ),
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
