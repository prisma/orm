#!/usr/bin/env node
/**
 * Gives every stored contract hash in a project the value this release computes. A contract's storage, profile and execution hashes used to cover a stand-in contract: the section, plus `schemaVersion: "1"` and blank `profileHash`, `roots`, `domain`, `extensions`, `meta` and `capabilities`. They now cover only their own section: `{ storage }`, `{ requiredCapabilities }` (the sorted list of keys) and `{ execution }`, without the target or the family. The canonicalization also used to leave out every `false`, empty list and empty object outside a list of kept paths; it now leaves out no value except the defaults each family names in its storage, so a value such as a restrictive policy's `permissive: false`, which the file kept and the hash left out, is now in the hash. Each family also orders the storage lists whose order has no meaning, by name and then by content: a SQL table's checks, foreign keys, indexes and uniques, and a MongoDB collection's indexes. So two contracts that list them in another order now have one storage hash.
 *
 * It also gives every contract the name and the keys this release reads for the capabilities it requires. A contract stored them as `capabilities`, each key in the namespace of its vocabulary: `sql.` for a key the SQL targets share and `postgres.` for PostgreSQL's own. It now stores them as `requiredCapabilities`, each key in the namespace of who provides it: `conn.interactiveTransactions` for the connection, and `db.` for every other key, which the database provides. A PostgreSQL contract also loses the nine keys the release candidates wrote that nothing reads: `postgres.jsonAgg`, `postgres.lateral`, `postgres.limit`, `postgres.orderBy`, `postgres.returning`, `postgres.paradedb/bm25`, `postgres.pgvector.cosine`, `postgres.postgis.geometry` and `sql.enums`; and any contract loses the keys in a namespace other than `sql` and `postgres`, such as one an extension declared, which nothing reads either. The list is stored as the sorted keys, such as `["conn.interactiveTransactions", "db.returning"]`, and the profile hash covers that list. A contract a development build wrote, with `requiredCapabilities` grouped by provider (`{ "db": { "returning": true } }`), gets the list too; a contract already in the list form keeps it. In `contract.d.ts` the script writes the type of the list too, when it finds it just before `extensions`. A snapshot cannot be emitted again, so this script is the only thing that rewrites one; this release refuses a contract that stores `capabilities` or groups `requiredCapabilities`.
 *
 * Usage: node contract-hash-inputs.ts [project-root]
 *
 * The project root defaults to the working directory. The script reads and writes files only; it needs no database. It walks the root, skipping `node_modules`, `dist`, `build`, directories whose name starts with a dot and, in a git repository, the files and folders git ignores, unless git ignores the root itself, except a migrations folder (one holding the contract snapshot store, a migration package or a ref file, directly or in a space folder) and what is in it, since nothing else writes those files again, and finds stored files the way the `stored-files-format-version` script does: a contract by its content (`targetFamily` and `storage`) in any `*.json` file, a `migration.json` by the `ops.json` next to it, and a ref file by where Prisma writes refs or by its content.
 *
 * First it checks every contract: each stored `storageHash`, `profileHash` and `executionHash`, and each snapshot directory's name, must be the hash the old rules or the new rules give the contract's content. Two exceptions: a snapshot's profile and execution hash may come from an earlier release's rules, and a MongoDB snapshot may keep the storage hash it had before an earlier upgrade step rewrote its content; both get the hashes their content gives. Then it checks each `migration.json` against its `migrationHash`, and that each `from`, `to` and ref `hash` names a contract of the project. If any check fails, it changes no file, prints one line per problem and exits 1. A hash that does not match the content means the file was edited by hand or comes from another release; fix that first.
 *
 * It reads a stored file whether or not it has a `formatVersion`, and leaves its format version as it is: a file a release candidate wrote keeps `"schemaVersion": "1"`, or no version field, and this release reads it as format version 0.
 *
 * A contract that is not a snapshot and whose storage hash no migration, ref or snapshot names, such as a hand-made test fixture, does not stop the upgrade when its hashes are wrong: it is reported, left unchanged, and makes the script exit 1. An intermediate contract, one in a migration's directory beside its `migration.ts`, which reads it to type a data migration's queries, is the exception: when its hashes are wrong it is listed as an intermediate contract and left unchanged, and the script still exits 0, since that `migration.ts` is not run again after this upgrade.
 *
 * A contract whose `execution.mutations.defaults` refs still have the keys `table` and `column`, which 8.0.0-rc.13 renamed to `entry` and `field`, stops the run when it is a snapshot or something names its storage hash: the script changes no file and gives the command of the 8.0.0-rc.12 to 8.0.0-rc.13 step that renames them. Such a contract that nothing names is left alone like one with wrong hashes: an intermediate contract is listed as one, and any other is reported and makes the script exit 1.
 *
 * Otherwise it rewrites: the three hashes in every contract; the same hashes in the `contract.d.ts` beside it; each snapshot directory's name; `from`, `to` and `migrationHash` in every `migration.json`, and the storage hashes in the `ops.json` beside it; `hash` in every ref file; and every old storage hash in every `migration.ts` (snapshot import paths and hash literals). It edits each file's text, so every other byte stays, including a leading byte order mark, and replaces each file in one rename, so a run that stops partway can be run again to finish. It prints what it changed and each hash it replaced. A `contract.d.ts` whose hashes it cannot match with its contract, or a migration or ref naming a hash it cannot tell the new value of, is reported, left unchanged, and makes it exit 1. A second run changes nothing.
 *
 * The hash rules, old and new, the families' normal forms of storage and the migration hash rule are copied from Prisma's packages, because a project's strict `node_modules` does not expose them.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  type Dirent,
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

type Json = null | boolean | number | string | Json[] | JsonRecord;
interface JsonRecord {
  [key: string]: Json;
}

type Family = 'sql' | 'mongo';
type HashKind = 'storage' | 'profile' | 'execution';

const SKIPPED_DIRECTORIES = new Set(['node_modules', 'dist', 'build']);
const SPACE_ID = /^[a-z][a-z0-9_-]{0,63}$/;
const HASH = /^[0-9a-f]{64}$/;
const REF_HASH = /^(empty|[0-9a-f]{64})$/;
const BYTE_ORDER_MARK = '﻿';
const UNKNOWN_HASH =
  'is a storage hash no contract or snapshot in the project has, so the script cannot tell its new value.';
const TEMPORARY_SUFFIX = '.contract-hash-inputs-tmp';
const REMOVED_SUFFIX = '.contract-hash-inputs-removed';

function isRecord(value: unknown): value is JsonRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** Stores `value` as an own key of `target`, so a key named `__proto__` is a key rather than the prototype. */
function defineOwn(target: JsonRecord, key: string, value: Json): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function sortKeys(value: Json): Json {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!isRecord(value)) return value;
  const sorted: JsonRecord = {};
  for (const key of Object.keys(value).sort(compareCodeUnits)) {
    const child = value[key];
    if (child !== undefined) defineOwn(sorted, key, sortKeys(child));
  }
  return sorted;
}

function canonicalizeJson(value: Json): string {
  return JSON.stringify(sortKeys(value));
}

// ---------------------------------------------------------------------------
// Canonicalization, shared by the old and the new hash rules.

type PathSegment = string | readonly string[];
type PathPattern = readonly PathSegment[];

function matchesPath(path: readonly string[], pattern: PathPattern): boolean {
  if (path.length !== pattern.length) return false;
  return pattern.every((segment, index) => {
    const value = path[index];
    if (value === undefined) return false;
    if (segment === '*') return true;
    return typeof segment === 'string' ? value === segment : segment.includes(value);
  });
}

const FRAMEWORK_REQUIRED: readonly PathPattern[] = [
  ['domain', 'namespaces'],
  ['domain', 'namespaces', '*'],
  ['domain', 'namespaces', '*', 'models'],
  ['domain', 'namespaces', '*', 'models', '*', 'relations'],
  ['domain', 'namespaces', '*', 'models', '*', 'storage'],
  ['storage', 'namespaces'],
  ['storage', 'namespaces', '*', 'entries'],
  ['roots'],
  ['extensions'],
  ['extensions', '*'],
  ['capabilities'],
  ['meta'],
  ['execution', 'mutations', 'defaults'],
];

const SQL_PRESERVED_EMPTY: readonly PathPattern[] = [
  ['storage', 'namespaces', '*', 'entries', 'table'],
  ['storage', 'namespaces', '*', 'entries', 'table', '*'],
  ['storage', 'namespaces', '*', 'entries', 'table', '*', ['uniques', 'indexes', 'foreignKeys']],
  ['storage', 'namespaces', '*', 'entries', 'table', '*', 'indexes', 'unique'],
  ['storage', 'namespaces', '*', 'entries', 'table', '*', 'columns', '*', 'default', 'value'],
  ['domain', 'namespaces', '*', 'models', '*', 'fields'],
  ['domain', 'namespaces', '*', 'models', '*', 'storage', 'fields'],
];
const SQL_COLUMN_DEFAULT_VALUE: PathPattern = [
  'storage',
  'namespaces',
  '*',
  'entries',
  'table',
  '*',
  'columns',
  '*',
  'default',
  'value',
];
const MONGO_PRESERVED_EMPTY: readonly PathPattern[] = [
  ['storage', 'namespaces', '*', 'entries', 'collection'],
  ['storage', 'namespaces', '*', 'entries', 'collection', '*'],
  ['domain', 'namespaces', '*', 'models', '*', 'fields'],
  ['domain', 'namespaces', '*', 'models', '*', 'storage', 'fields'],
];

type PreserveEmpty = (path: readonly string[]) => boolean;

const PRESERVE_EMPTY: Record<Family, PreserveEmpty> = {
  sql: (path) =>
    (path.length >= SQL_COLUMN_DEFAULT_VALUE.length &&
      matchesPath(path.slice(0, SQL_COLUMN_DEFAULT_VALUE.length), SQL_COLUMN_DEFAULT_VALUE)) ||
    SQL_PRESERVED_EMPTY.some((pattern) => matchesPath(path, pattern)),
  mongo: (path) =>
    path.at(-1) === 'additionalProperties' ||
    (path.includes('jsonSchema') && (path.at(-2) === 'properties' || path.at(-1) === 'items')) ||
    MONGO_PRESERVED_EMPTY.some((pattern) => matchesPath(path, pattern)),
};

function isDefaultValue(value: Json): boolean {
  if (value === false) return true;
  if (Array.isArray(value)) return value.length === 0;
  return isRecord(value) && Object.keys(value).length === 0;
}

function omitDefaults(
  value: Json,
  path: readonly string[],
  preserveEmpty: PreserveEmpty | undefined,
): Json {
  if (Array.isArray(value)) return value.map((item) => omitDefaults(item, path, preserveEmpty));
  if (!isRecord(value)) return value;
  const result: JsonRecord = {};
  for (const [key, child] of Object.entries(value)) {
    const childPath = [...path, key];
    if (key === '_generated') continue;
    if (key === 'generated' && child === false) continue;
    if ((key === 'onDelete' || key === 'onUpdate') && child === 'noAction') continue;
    if (
      isDefaultValue(child) &&
      key !== 'nullable' &&
      !(key === 'elementNullable' && path.at(-1) === 'many') &&
      !FRAMEWORK_REQUIRED.some((pattern) => matchesPath(childPath, pattern)) &&
      !(preserveEmpty?.(childPath) ?? false)
    )
      continue;
    defineOwn(result, key, omitDefaults(child, childPath, preserveEmpty));
  }
  return result;
}

function compareByName(a: Json, b: Json): number {
  const nameA = isRecord(a) && typeof a['name'] === 'string' ? a['name'] : '';
  const nameB = isRecord(b) && typeof b['name'] === 'string' ? b['name'] : '';
  return compareCodeUnits(nameA, nameB);
}

/** The SQL family's storage sort: each table's `checks`, `indexes` and `uniques` by name. */
function sortSqlStorage(storage: Json): Json {
  if (!isRecord(storage) || !isRecord(storage['namespaces'])) return storage;
  const namespaces: JsonRecord = { ...storage['namespaces'] };
  for (const [namespaceId, namespace] of Object.entries(namespaces)) {
    if (!isRecord(namespace) || !isRecord(namespace['entries'])) continue;
    const entries = namespace['entries'];
    if (!isRecord(entries['table'])) continue;
    const tables: JsonRecord = { ...entries['table'] };
    for (const [tableName, table] of Object.entries(tables)) {
      if (!isRecord(table)) continue;
      const sorted: JsonRecord = { ...table };
      for (const key of ['checks', 'indexes', 'uniques']) {
        const list = table[key];
        if (Array.isArray(list)) sorted[key] = [...list].sort(compareByName);
      }
      defineOwn(tables, tableName, sorted);
    }
    defineOwn(namespaces, namespaceId, {
      ...namespace,
      entries: { ...entries, table: tables },
    });
  }
  return { ...storage, namespaces };
}

interface Hooks {
  readonly preserveEmpty?: PreserveEmpty;
  readonly sortStorage?: (storage: Json) => Json;
}

function storageHooks(family: Family): Hooks {
  return family === 'sql'
    ? { preserveEmpty: PRESERVE_EMPTY.sql, sortStorage: sortSqlStorage }
    : { preserveEmpty: PRESERVE_EMPTY.mongo };
}

function canonicalSections(sections: JsonRecord, hooks: Hooks): JsonRecord {
  const withoutDefaults = omitDefaults(sections, [], hooks.preserveEmpty);
  if (!isRecord(withoutDefaults)) return {};
  const withSortedStorage =
    hooks.sortStorage !== undefined && withoutDefaults['storage'] !== undefined
      ? { ...withoutDefaults, storage: hooks.sortStorage(withoutDefaults['storage']) }
      : withoutDefaults;
  const sorted = sortKeys(withSortedStorage);
  return isRecord(sorted) ? sorted : {};
}

// ---------------------------------------------------------------------------
// The hash inputs.

interface ContractSections {
  readonly family: Family;
  readonly target: string;
  readonly storage: JsonRecord;
  /** The capabilities as the file stores them under `capabilities`, which the old profile hash of a MongoDB contract covered; empty for any other file. */
  readonly storedCapabilities: JsonRecord;
  /** The keys of the capabilities, as this release stores them under `requiredCapabilities`: sorted, without duplicates. */
  readonly requiredCapabilities: readonly string[];
  /** The capabilities grouped by provider, when the file stores them so, as development builds wrote them. Their profile hash covered the flags that are on. */
  readonly groupedCapabilities: JsonRecord | undefined;
  /** Whether the file stores them in an earlier form, under `capabilities` or grouped by provider, so the script writes the list. */
  readonly rewritesCapabilities: boolean;
  readonly execution: JsonRecord | undefined;
}

type HashSet = { readonly [kind in HashKind]?: string };

function withoutNamespaceKinds(storage: JsonRecord): JsonRecord {
  const namespaces = storage['namespaces'];
  if (!isRecord(namespaces)) return storage;
  const stripped: JsonRecord = {};
  for (const [namespaceId, namespace] of Object.entries(namespaces)) {
    if (isRecord(namespace)) {
      const { kind: _kind, ...rest } = namespace;
      defineOwn(stripped, namespaceId, rest);
    } else {
      defineOwn(stripped, namespaceId, namespace);
    }
  }
  return { ...storage, namespaces: stripped };
}

/** The capabilities a development build's profile hash covered: a flag that is `false` means the same as an absent one. */
function capabilitiesThatAreOn(capabilities: JsonRecord): JsonRecord {
  const on: JsonRecord = {};
  for (const [namespace, flags] of Object.entries(capabilities)) {
    if (!isRecord(flags)) continue;
    const kept = without(flags, (_flag, value) => value !== true);
    if (Object.keys(kept).length > 0) defineOwn(on, namespace, kept);
  }
  return on;
}

/** The capabilities the old rule's profile hash covered: none for SQL, the contract's own for MongoDB. */
function oldProfileCapabilities(contract: ContractSections): JsonRecord {
  return contract.family === 'sql' ? {} : contract.storedCapabilities;
}

const OLD_TOP_LEVEL_ORDER = [
  'targetFamily',
  'target',
  'profileHash',
  'roots',
  'domain',
  'storage',
  'execution',
  'capabilities',
  'extensions',
  'meta',
];

/** The hash rule up to this release: the section inside a stand-in contract, with `schemaVersion: "1"` first. */
function oldHash(contract: ContractSections, section: JsonRecord, hooks: Hooks): string {
  const standIn: JsonRecord = {
    targetFamily: contract.family,
    target: contract.target,
    profileHash: '',
    roots: {},
    domain: { namespaces: {} },
    storage: {},
    extensions: {},
    capabilities: {},
    meta: {},
    ...section,
  };
  const canonical = canonicalSections(standIn, hooks);
  const ordered: JsonRecord = { schemaVersion: '1' };
  for (const key of OLD_TOP_LEVEL_ORDER) {
    const value = canonical[key];
    if (value !== undefined) ordered[key] = value;
  }
  return sha256(JSON.stringify(ordered, null, 2));
}

/**
 * The required fields of the PostgreSQL entity kinds that can hold a `false`, `[]` or `{}`: a policy's `roles` and `permissive`, and a native enum's `members`. The earlier release's PostgreSQL serializer kept every required field of an entity kind in the file, and its hash left them out like any other such value.
 */
const WRITTEN_BUT_NOT_HASHED: readonly PathPattern[] = [
  ['storage', 'namespaces', '*', 'entries', 'policy', '*', ['roles', 'permissive']],
  ['storage', 'namespaces', '*', 'entries', 'native_enum', '*', 'members'],
];

function isWrittenButNotHashed(path: readonly string[]): boolean {
  return WRITTEN_BUT_NOT_HASHED.some((pattern) => matchesPath(path, pattern));
}

/**
 * The old rule as the earlier release applied it when it wrote a file. It left out each `false`, `[]` and `{}` once, so a value that held only such values, such as an index's `options: { fastupdate: false }`, was hashed and written as `{}`. Read back, the old rule leaves that `{}` out too, which gives another hash; the hash the release stored is the one of the section as written, without the fields it wrote but did not hash.
 */
function oldHashAsWritten(contract: ContractSections, section: JsonRecord, hooks: Hooks): string {
  const sectionKeys = Object.keys(section);
  return oldHash(contract, section, {
    ...hooks,
    preserveEmpty: (path) =>
      (sectionKeys.includes(path[0] ?? '') && !isWrittenButNotHashed(path)) ||
      (hooks.preserveEmpty?.(path) ?? false),
  });
}

/**
 * The old hash of each kind the contract stores: by the old rule, or by the old rule as the earlier release applied it when it wrote the file. A snapshot named by its storage hash as written keeps that name until the script renames its directory, after it has rewritten the stored hash, so a run that stopped in between is finished by the next.
 */
function storedOldHashes(
  sections: ContractSections,
  stored: StoredHashes,
  snapshotHash: string | undefined,
): HashSet {
  const profileSection = { capabilities: oldProfileCapabilities(sections) };
  const byRule = contractHashes(sections, oldHash, profileSection);
  const asWritten = contractHashes(sections, oldHashAsWritten, profileSection);
  const hashes: { [kind in HashKind]?: string } = {};
  const grouped = groupedProfileHash(sections);
  if (grouped !== undefined && stored.profile === grouped) hashes.profile = grouped;
  for (const kind of ['storage', 'profile', 'execution'] as const) {
    const isAsWritten =
      (stored[kind] !== byRule[kind] && stored[kind] === asWritten[kind]) ||
      (kind === 'storage' && snapshotHash !== undefined && snapshotHash === asWritten[kind]);
    const hash = isAsWritten ? asWritten[kind] : byRule[kind];
    if (hash !== undefined && hashes[kind] === undefined) hashes[kind] = hash;
  }
  return hashes;
}

// ---------------------------------------------------------------------------
// The families' normal form of storage under the new rule. The canonicalizer leaves out no value; each family leaves out only the fields it names, and orders the lists whose order has no meaning.

type Normalize = (value: JsonRecord) => JsonRecord;

function without(record: JsonRecord, leaveOut: (key: string, value: Json) => boolean): JsonRecord {
  const kept: JsonRecord = {};
  for (const [key, value] of Object.entries(record)) {
    if (!leaveOut(key, value)) defineOwn(kept, key, value);
  }
  return kept;
}

function withEntry(record: JsonRecord, key: string, value: Json | undefined): JsonRecord {
  if (value === undefined) return record;
  const next: JsonRecord = { ...record };
  defineOwn(next, key, value);
  return next;
}

function mapRecordValues(value: Json | undefined, map: Normalize): Json | undefined {
  if (!isRecord(value)) return value;
  const mapped: JsonRecord = {};
  for (const [key, entry] of Object.entries(value)) {
    defineOwn(mapped, key, isRecord(entry) ? map(entry) : entry);
  }
  return mapped;
}

function mapListItems(value: Json | undefined, map: Normalize): Json | undefined {
  return Array.isArray(value)
    ? value.map((entry) => (isRecord(entry) ? map(entry) : entry))
    : value;
}

const isEmptyRecord = (value: Json): boolean => isRecord(value) && Object.keys(value).length === 0;
const isEmptyList = (value: Json): boolean => Array.isArray(value) && value.length === 0;
const withoutManyFalse: Normalize = (field) =>
  without(field, (key, value) => key === 'many' && value === false);
const withoutEmptyTypeParams: Normalize = (record) =>
  without(record, (key, value) => key === 'typeParams' && isEmptyRecord(value));

function normalFieldType(fieldType: JsonRecord): JsonRecord {
  const kept = withoutEmptyTypeParams(fieldType);
  return withEntry(kept, 'members', mapListItems(kept['members'], withoutEmptyTypeParams));
}

function normalValueObjectField(field: JsonRecord): JsonRecord {
  const kept = withoutManyFalse(field);
  return isRecord(kept['type']) ? withEntry(kept, 'type', normalFieldType(kept['type'])) : kept;
}

function normalValueObject(valueObject: JsonRecord): JsonRecord {
  return withEntry(
    valueObject,
    'fields',
    mapRecordValues(valueObject['fields'], normalValueObjectField),
  );
}

function contentOf(entry: Json): string {
  return JSON.stringify(sortKeys(entry));
}

function compareByNameThenContent(a: Json, b: Json): number {
  return compareByName(a, b) || compareCodeUnits(contentOf(a), contentOf(b));
}

function sortListsOf(
  record: JsonRecord,
  keys: readonly string[],
  compare: (a: Json, b: Json) => number,
): JsonRecord {
  let next = record;
  for (const key of keys) {
    const list = next[key];
    if (Array.isArray(list)) next = withEntry(next, key, [...list].sort(compare));
  }
  return next;
}

function normalStorageWith(entriesOf: Normalize): (storage: JsonRecord) => JsonRecord {
  return (storage) =>
    withEntry(
      storage,
      'namespaces',
      mapRecordValues(storage['namespaces'], (namespace) =>
        isRecord(namespace['entries'])
          ? withEntry(namespace, 'entries', entriesOf(namespace['entries']))
          : namespace,
      ),
    );
}

function sqlIndex(index: JsonRecord): JsonRecord {
  return without(
    index,
    (key, value) =>
      (key === 'columns' && isEmptyList(value)) || (key === 'options' && isEmptyRecord(value)),
  );
}

function sqlForeignKey(foreignKey: JsonRecord): JsonRecord {
  return without(
    foreignKey,
    (key, value) =>
      (key === 'index' && typeof value === 'boolean') ||
      ((key === 'onDelete' || key === 'onUpdate') && value === 'noAction'),
  );
}

function sqlTable(table: JsonRecord): JsonRecord {
  let next = without(table, (key, value) => key === 'checks' && isEmptyList(value));
  next = withEntry(
    next,
    'columns',
    mapRecordValues(next['columns'], (column) => withoutEmptyTypeParams(withoutManyFalse(column))),
  );
  next = withEntry(next, 'indexes', mapListItems(next['indexes'], sqlIndex));
  next = withEntry(next, 'foreignKeys', mapListItems(next['foreignKeys'], sqlForeignKey));
  return sortListsOf(
    next,
    ['checks', 'foreignKeys', 'indexes', 'uniques'],
    compareByNameThenContent,
  );
}

function sqlEntries(entries: JsonRecord): JsonRecord {
  const kept = without(entries, (key, value) => key !== 'table' && isEmptyRecord(value));
  const withTables = withEntry(kept, 'table', mapRecordValues(kept['table'], sqlTable));
  return withEntry(
    withTables,
    'valueObject',
    mapRecordValues(kept['valueObject'], normalValueObject),
  );
}

function sqlNormalStorage(storage: JsonRecord): JsonRecord {
  const withNamespaces = normalStorageWith(sqlEntries)(storage);
  return withEntry(
    withNamespaces,
    'types',
    mapRecordValues(withNamespaces['types'], withoutEmptyTypeParams),
  );
}

const MONGO_FALSE_BY_DEFAULT_COLLATION_FLAGS = new Set(['caseLevel', 'numericOrdering']);
const MONGO_FALSE_BY_DEFAULT_INDEX_FLAGS = new Set(['unique', 'sparse']);
const MONGO_SUBSCHEMA_KEYWORDS = new Set([
  'items',
  'not',
  'additionalProperties',
  'additionalItems',
]);
const MONGO_SUBSCHEMA_LIST_KEYWORDS = new Set(['oneOf', 'anyOf', 'allOf', 'items']);
const MONGO_SUBSCHEMA_MAP_KEYWORDS = new Set(['properties', 'patternProperties', 'dependencies']);

const mongoCollation: Normalize = (collation) =>
  without(
    collation,
    (key, value) => MONGO_FALSE_BY_DEFAULT_COLLATION_FLAGS.has(key) && value === false,
  );

function mongoIndex(index: JsonRecord): JsonRecord {
  const kept = without(
    index,
    (key, value) => MONGO_FALSE_BY_DEFAULT_INDEX_FLAGS.has(key) && value === false,
  );
  return isRecord(kept['collation'])
    ? withEntry(kept, 'collation', mongoCollation(kept['collation']))
    : kept;
}

function mongoJsonSchema(schema: JsonRecord): JsonRecord {
  const kept = without(
    schema,
    (key, value) =>
      (key === 'required' && isEmptyList(value)) || (key === 'properties' && isEmptyRecord(value)),
  );
  const next: JsonRecord = {};
  for (const [key, value] of Object.entries(kept)) {
    let mapped: Json | undefined = value;
    if (MONGO_SUBSCHEMA_MAP_KEYWORDS.has(key)) mapped = mapRecordValues(value, mongoJsonSchema);
    else if (MONGO_SUBSCHEMA_LIST_KEYWORDS.has(key) && Array.isArray(value))
      mapped = mapListItems(value, mongoJsonSchema);
    else if (MONGO_SUBSCHEMA_KEYWORDS.has(key) && isRecord(value)) mapped = mongoJsonSchema(value);
    defineOwn(next, key, mapped ?? value);
  }
  return next;
}

function mongoCollection(collection: JsonRecord): JsonRecord {
  let next = without(collection, (key, value) => key === 'indexes' && isEmptyList(value));
  next = withEntry(next, 'indexes', mapListItems(next['indexes'], mongoIndex));
  next = sortListsOf(next, ['indexes'], compareByNameThenContent);
  const validator = next['validator'];
  if (isRecord(validator) && isRecord(validator['jsonSchema'])) {
    next = withEntry(
      next,
      'validator',
      withEntry(validator, 'jsonSchema', mongoJsonSchema(validator['jsonSchema'])),
    );
  }
  const options = next['options'];
  if (isRecord(options) && isRecord(options['collation'])) {
    next = withEntry(
      next,
      'options',
      withEntry(options, 'collation', mongoCollation(options['collation'])),
    );
  }
  return next;
}

function mongoEntries(entries: JsonRecord): JsonRecord {
  const kept = without(entries, (key, value) => key !== 'collection' && isEmptyRecord(value));
  const withCollections = withEntry(
    kept,
    'collection',
    mapRecordValues(kept['collection'], mongoCollection),
  );
  return withEntry(
    withCollections,
    'valueObject',
    mapRecordValues(kept['valueObject'], normalValueObject),
  );
}

const NEW_NORMAL_STORAGE: Record<Family, Normalize> = {
  sql: sqlNormalStorage,
  mongo: normalStorageWith(mongoEntries),
};

/** The hash rule from this release: the section alone, under its own key, with no value left out but the defaults the family names in its storage. The profile hash covers the contract's own required capabilities that are on, in every family. */
function newHash(contract: ContractSections, section: JsonRecord): string {
  const storage = section['storage'];
  const normal = isRecord(storage)
    ? { ...section, storage: NEW_NORMAL_STORAGE[contract.family](storage) }
    : section;
  return sha256(JSON.stringify(sortKeys(normal), null, 2));
}

/**
 * The new storage hash of the contract as the earlier release wrote it from the same source: each `false`, `[]` and `{}` it left out once, but the ones it kept. Databases that release migrated were built from that contract, so this is the hash they are at.
 */
function newStorageHashAsTheEarlierReleaseWrote(contract: ContractSections): string {
  const preserveEmpty = PRESERVE_EMPTY[contract.family];
  const written = omitDefaults(
    { storage: contract.storage },
    [],
    (path) => isWrittenButNotHashed(path) || preserveEmpty(path),
  );
  const storage = isRecord(written) && isRecord(written['storage']) ? written['storage'] : {};
  return newHash(contract, { storage: withoutNamespaceKinds(storage) });
}

function contractHashes(
  contract: ContractSections,
  rule: (contract: ContractSections, section: JsonRecord, hooks: Hooks) => string,
  profileSection: JsonRecord,
): HashSet {
  const storage = rule(
    contract,
    { storage: withoutNamespaceKinds(contract.storage) },
    storageHooks(contract.family),
  );
  const profile = rule(contract, profileSection, {});
  if (contract.execution === undefined) return { storage, profile };
  return { storage, profile, execution: rule(contract, { execution: contract.execution }, {}) };
}

function computeMigrationHash(metadata: JsonRecord, ops: Json): string {
  const { migrationHash: _migrationHash, formatVersion: _formatVersion, ...rest } = metadata;
  const parts = [canonicalizeJson(rest), canonicalizeJson(ops)].map(sha256);
  return sha256(canonicalizeJson(parts));
}

// ---------------------------------------------------------------------------
// The required capabilities. Up to this release a contract stored them as `capabilities`, each key in the namespace of its vocabulary: `sql.` for a key the SQL targets share, `postgres.` for PostgreSQL's own. Now it stores them as `requiredCapabilities`, each key in the namespace of who provides it: `db.` for the database and `conn.` for the connection.

const CONNECTION_FLAGS: ReadonlySet<string> = new Set(['interactiveTransactions']);
const VOCABULARY_NAMESPACES: ReadonlySet<string> = new Set(['sql', 'postgres']);

/** The flags the release candidates wrote into every PostgreSQL contract that nothing reads, which no PostgreSQL contract keeps. */
const RETIRED_POSTGRES_CAPABILITIES: Readonly<Record<string, ReadonlySet<string>>> = {
  postgres: new Set([
    'jsonAgg',
    'lateral',
    'limit',
    'orderBy',
    'returning',
    'paradedb/bm25',
    'pgvector.cosine',
    'postgis.geometry',
  ]),
  sql: new Set(['enums']),
};

function isRetired(target: string, namespace: string, flag: string): boolean {
  return target === 'postgres' && RETIRED_POSTGRES_CAPABILITIES[namespace]?.has(flag) === true;
}

function sortedKeys(keys: Iterable<string>): readonly string[] {
  return [...new Set(keys)].sort(compareCodeUnits);
}

/** `capabilities` as keys, each in the namespace of its provider, or why it cannot be. It leaves out what nothing reads: PostgreSQL's retired keys, and every key in another namespace, such as one an extension declared in an earlier release. */
function requiredCapabilitiesFrom(
  capabilities: JsonRecord,
  target: string,
): readonly string[] | string {
  const required = new Map<string, Json>();
  for (const [namespace, flags] of Object.entries(capabilities)) {
    if (!VOCABULARY_NAMESPACES.has(namespace)) continue;
    if (!isRecord(flags)) return `its "capabilities.${namespace}" is not an object`;
    for (const [flag, value] of Object.entries(flags)) {
      if (isRetired(target, namespace, flag)) continue;
      const provider = namespace === 'sql' && CONNECTION_FLAGS.has(flag) ? 'conn' : 'db';
      const key = `${provider}.${flag}`;
      const earlier = required.get(key);
      if (earlier !== undefined && earlier !== value)
        return `its "capabilities" give the flag ${JSON.stringify(flag)} two values, which become one key, ${key}`;
      required.set(key, value);
    }
  }
  return sortedKeys([...required].filter(([, value]) => value === true).map(([key]) => key));
}

/** The keys of capabilities a development build grouped by provider, or why they cannot be read. */
function keysOfGroupedCapabilities(grouped: JsonRecord): readonly string[] | string {
  const keys: string[] = [];
  for (const [provider, flags] of Object.entries(grouped)) {
    if (!isRecord(flags)) return `its "requiredCapabilities.${provider}" is not an object`;
    for (const [flag, value] of Object.entries(flags))
      if (value === true) keys.push(`${provider}.${flag}`);
  }
  return sortedKeys(keys);
}

type StoredCapabilities = Pick<
  ContractSections,
  'storedCapabilities' | 'requiredCapabilities' | 'groupedCapabilities' | 'rewritesCapabilities'
>;

/** The capabilities `value` stores, as it stores them and as this release stores them, or why they cannot be read. A release candidate stored them as `capabilities`, a development build grouped them by provider under `requiredCapabilities`, and this release stores the list of keys. */
function capabilitiesOf(value: JsonRecord, target: string): StoredCapabilities | string {
  const stored = value['capabilities'];
  const required = value['requiredCapabilities'];
  if (stored !== undefined && required !== undefined)
    return 'it has both "capabilities" and "requiredCapabilities"';
  if (Array.isArray(required)) {
    if (!required.every((key) => typeof key === 'string'))
      return 'its "requiredCapabilities" lists a value that is not a string';
    return {
      storedCapabilities: {},
      requiredCapabilities: sortedKeys(required),
      groupedCapabilities: undefined,
      rewritesCapabilities: false,
    };
  }
  if (required !== undefined) {
    if (!isRecord(required)) return 'its "requiredCapabilities" is neither a list nor an object';
    const keys = keysOfGroupedCapabilities(required);
    if (typeof keys === 'string') return keys;
    return {
      storedCapabilities: {},
      requiredCapabilities: keys,
      groupedCapabilities: required,
      rewritesCapabilities: true,
    };
  }
  const storedCapabilities = isRecord(stored) ? stored : {};
  const converted = requiredCapabilitiesFrom(storedCapabilities, target);
  if (typeof converted === 'string') return converted;
  return {
    storedCapabilities,
    requiredCapabilities: converted,
    groupedCapabilities: undefined,
    rewritesCapabilities: stored !== undefined,
  };
}

/** The profile hash a development build stored for capabilities it grouped by provider. */
function groupedProfileHash(sections: ContractSections): string | undefined {
  if (sections.groupedCapabilities === undefined) return undefined;
  return newHash(sections, {
    requiredCapabilities: capabilitiesThatAreOn(sections.groupedCapabilities),
  });
}

function withRequiredCapabilities(value: JsonRecord, sections: ContractSections): JsonRecord {
  if (!sections.rewritesCapabilities) return value;
  const { capabilities: _capabilities, requiredCapabilities: _required, ...rest } = value;
  return { ...rest, requiredCapabilities: [...sections.requiredCapabilities] };
}

/** The index just past the JSON string that starts at `start`. */
function stringEnd(text: string, start: number): number {
  let i = start + 1;
  while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
  return i + 1;
}

/** The index just past the JSON value that starts at `start`. */
function valueEnd(text: string, start: number): number {
  let depth = 0;
  let i = start;
  while (i < text.length) {
    const char = text[i];
    if (char === '"') {
      i = stringEnd(text, i);
      if (depth === 0) return i;
      continue;
    }
    if (char === '{' || char === '[') depth++;
    else if (char === '}' || char === ']') {
      if (depth === 0) return i;
      depth--;
      if (depth === 0) return i + 1;
    } else if (char === ',' && depth === 0) return i;
    i++;
  }
  return i;
}

/** Where the member `key` of the top-level JSON object in `text` starts, and where its value starts and ends. */
function topLevelMember(
  text: string,
  key: string,
): { readonly start: number; readonly valueStart: number; readonly end: number } | undefined {
  let depth = 0;
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    if (char === '"') {
      const end = stringEnd(text, i);
      if (depth === 1) {
        let colon = end;
        while (/\s/.test(text[colon] ?? '')) colon++;
        if (text[colon] === ':' && JSON.parse(text.slice(i, end)) === key) {
          let valueStart = colon + 1;
          while (/\s/.test(text[valueStart] ?? '')) valueStart++;
          return { start: i, valueStart, end: valueEnd(text, valueStart) };
        }
      }
      i = end;
      continue;
    }
    if (char === '{' || char === '[') depth++;
    else if (char === '}' || char === ']') depth--;
    i++;
  }
  return undefined;
}

/** The indentation of the line `index` is on. */
function indentationAt(text: string, index: number): string {
  const lineStart = text.lastIndexOf('\n', index - 1) + 1;
  return /^[ \t]*/.exec(text.slice(lineStart))?.[0] ?? '';
}

/** How a value written over several lines lays them out: its line ending, and the indentation each level adds to `indentation`, the indentation of the line it starts on. */
interface Layout {
  readonly newline: string;
  readonly step: string;
}

function layoutOf(value: string, indentation: string): Layout {
  const newline = value.includes('\r\n') ? '\r\n' : '\n';
  const inner = /\n([ \t]*)\S/.exec(value)?.[1] ?? '';
  const step =
    inner.startsWith(indentation) && inner.length > indentation.length
      ? inner.slice(indentation.length)
      : '  ';
  return { newline, step };
}

/** The contract's text with its `capabilities` member, or a development build's grouped `requiredCapabilities`, replaced by `requiredCapabilities` holding `required`, written as the old value was: on one line, or over lines with its line ending and indentation. Every other byte stays. */
function withRequiredCapabilitiesText(
  text: string,
  required: readonly string[],
): string | undefined {
  const name = topLevelMember(text, 'capabilities') ? 'capabilities' : 'requiredCapabilities';
  const member = topLevelMember(text, name);
  if (member === undefined) return undefined;
  const oldValue = text.slice(member.valueStart, member.end);
  const indentation = indentationAt(text, member.start);
  const { newline, step } = layoutOf(oldValue, indentation);
  const newValue =
    oldValue.includes('\n') && required.length > 0
      ? JSON.stringify(required, null, step).split('\n').join(`${newline}${indentation}`)
      : JSON.stringify(required);
  const keyAndColon = text
    .slice(member.start, member.valueStart)
    .replace(`"${name}"`, '"requiredCapabilities"');
  return text.slice(0, member.start) + keyAndColon + newValue + text.slice(member.end);
}

/** The index just past the brace that closes the one at `open`. */
function closingBrace(text: string, open: number): number | undefined {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const char = text[i];
    if (char === "'" || char === '"') {
      const close = text.indexOf(char, i + 1);
      if (close < 0) return undefined;
      i = close;
    } else if (char === '{') depth++;
    else if (char === '}') {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return undefined;
}

/** The width `prisma contract emit` formats `contract.d.ts` to. */
const DTS_PRINT_WIDTH = 100;

/** `required` as `contract.d.ts` writes the type of the list, an array of the union of its keys, laid out as prettier lays it out at the print width: on one line when the member fits; otherwise the union on one line inside the parentheses when that fits; otherwise one key to a line. `layout` gives the line ending and indentation step. */
function unionArrayType(required: readonly string[], layout: Layout, indentation: string): string {
  const keys = required.map((key) => `'${key.replaceAll("'", "\\'")}'`);
  if (keys.length === 0) return 'readonly never[]';
  const [only] = keys;
  if (keys.length === 1 && only !== undefined) return `readonly ${only}[]`;
  const union = keys.join(' | ');
  const oneLine = `readonly (${union})[]`;
  const member = `${indentation}readonly requiredCapabilities: ${oneLine};`;
  if (member.length <= DTS_PRINT_WIDTH) return oneLine;
  const { newline, step } = layout;
  const unionLine = `${indentation}${step}${union}`;
  const lines =
    unionLine.length <= DTS_PRINT_WIDTH
      ? unionLine
      : keys.map((key) => `${indentation}${step}| ${key}`).join(newline);
  return `readonly (${newline}${lines}${newline}${indentation})[]`;
}

/** The `contract.d.ts` text with the contract's `capabilities` type, or a development build's grouped `requiredCapabilities` type, the one just before its `extensions` (or, in an older file, `extensionPacks`), replaced by `requiredCapabilities`, the array of the union of `required`'s keys. A file where that type is not found, such as one already in the list form, is returned as it is: its contract type stays valid, and `prisma contract emit` writes it again. */
function withRequiredCapabilitiesType(text: string, required: readonly string[]): string {
  const matches = [
    ...text.matchAll(/\breadonly (?:capabilities|requiredCapabilities):\s*\{/g),
  ].flatMap((match) => {
    const open = match.index + match[0].length - 1;
    const close = closingBrace(text, open);
    if (close === undefined) return [];
    return /^;\s*readonly (extensions|extensionPacks):/.test(text.slice(close))
      ? [{ start: match.index, open, close }]
      : [];
  });
  const [only] = matches;
  if (only === undefined || matches.length > 1) return text;
  const oldType = text.slice(only.open, only.close);
  const indentation = indentationAt(text, only.start);
  const newType = unionArrayType(required, layoutOf(oldType, indentation), indentation);
  return `${text.slice(0, only.start)}readonly requiredCapabilities: ${newType}${text.slice(only.close)}`;
}

// ---------------------------------------------------------------------------
// Finding stored files.

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function errorText(error: unknown): string {
  if (error instanceof Error && 'code' in error) return String(error.code);
  return error instanceof Error ? error.message : String(error);
}

function listDirectory(dir: string): Dirent[] | string {
  try {
    return readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      compareCodeUnits(a.name, b.name),
    );
  } catch (error) {
    return errorText(error);
  }
}

function isMigrationPackage(dir: string): boolean {
  return existsSync(join(dir, 'migration.json')) && existsSync(join(dir, 'ops.json'));
}

function hasSubdirectory(dir: string, holds: (path: string, name: string) => boolean): boolean {
  const entries = listDirectory(dir);
  return (
    typeof entries !== 'string' &&
    entries.some((entry) => {
      const path = join(dir, entry.name);
      return isDirectory(path) && holds(path, entry.name);
    })
  );
}

function isSnapshotStore(dir: string): boolean {
  return hasSubdirectory(
    dir,
    (path, name) => HASH.test(name) && existsSync(join(path, 'contract.json')),
  );
}

function isMigrationsDirectory(dir: string): boolean {
  return isSnapshotStore(join(dir, 'snapshots')) || hasSubdirectory(dir, isMigrationPackage);
}

function isRefLocation(root: string, path: string): boolean {
  const segments = relative(root, dirname(path)).split(sep);
  for (let i = segments.length - 1; i >= 0; i--) {
    if (segments[i] !== 'refs') continue;
    const owner = join(root, ...segments.slice(0, i));
    if (isMigrationsDirectory(owner)) return true;
    if (i > 0 && SPACE_ID.test(segments[i - 1] ?? '') && isMigrationsDirectory(dirname(owner)))
      return true;
  }
  return false;
}

function isInRefsDirectory(root: string, path: string): boolean {
  return relative(root, dirname(path)).split(sep).includes('refs');
}

function hasRefContent(value: JsonRecord): boolean {
  const hash = value['hash'];
  return (
    typeof hash === 'string' &&
    REF_HASH.test(hash) &&
    Array.isArray(value['invariants']) &&
    value['invariants'].every((item) => typeof item === 'string')
  );
}

function isContract(value: JsonRecord): boolean {
  return typeof value['targetFamily'] === 'string' && isRecord(value['storage']);
}

function isSnapshotDirectory(dir: string): boolean {
  return HASH.test(basename(dir)) && basename(dirname(dir)) === 'snapshots';
}

/** Whether the link at `path` is a snapshot directory or its `contract.json`, and the walk would read a contract there. */
function holdsSnapshotContract(root: string, path: string): boolean {
  const contract = isSnapshotDirectory(path) ? join(path, 'contract.json') : path;
  if (snapshotDirectoryHash(contract) === undefined) return false;
  const probe = emptyFiles();
  classify(root, contract, probe, [], relative(root, contract));
  return probe.contracts.length > 0;
}

function isInSnapshotDirectory(root: string, path: string): boolean {
  for (let dir = path; dir !== root && isInside(root, dir); dir = dirname(dir))
    if (isSnapshotDirectory(dir)) return true;
  return false;
}

/** The hash a snapshot's directory is named by, when `path` is a snapshot's `contract.json`. */
function snapshotDirectoryHash(path: string): string | undefined {
  const dir = dirname(path);
  return basename(path) === 'contract.json' && isSnapshotDirectory(dir) ? basename(dir) : undefined;
}

interface StoredText {
  readonly path: string;
  readonly bom: string;
  readonly text: string;
  readonly value: JsonRecord;
}

interface ProjectFiles {
  readonly contracts: StoredText[];
  readonly migrations: StoredText[];
  readonly refs: StoredText[];
  readonly migrationTs: string[];
  readonly unversioned: string[];
  /** Files and directories an interrupted run of this script left behind. */
  readonly leftovers: string[];
}

function emptyFiles(): ProjectFiles {
  return {
    contracts: [],
    migrations: [],
    refs: [],
    migrationTs: [],
    unversioned: [],
    leftovers: [],
  };
}

/** A file's text without a leading byte order mark, and the mark, so a rewrite can keep it. */
function readText(path: string): { readonly bom: string; readonly text: string } {
  const raw = readFileSync(path, 'utf8');
  const bom = raw.startsWith(BYTE_ORDER_MARK) ? BYTE_ORDER_MARK : '';
  return { bom, text: raw.slice(bom.length) };
}

function readStored(path: string): StoredText | string {
  let bom: string;
  let text: string;
  try {
    ({ bom, text } = readText(path));
  } catch (error) {
    return `cannot be read (${errorText(error)})`;
  }
  let value: Json;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return `is not valid JSON (${errorText(error)})`;
  }
  if (!isRecord(value)) return 'is not a JSON object';
  return { path, bom, text, value };
}

function classify(
  root: string,
  path: string,
  files: ProjectFiles,
  stops: string[],
  shown: string,
): void {
  const name = basename(path);
  const inPackage = name === 'migration.json' && isMigrationPackage(dirname(path));
  const atRefLocation = !name.endsWith('.contract.json') && isRefLocation(root, path);
  const mustParse = inPackage || atRefLocation || name === 'contract.json';
  const stored = readStored(path);
  if (typeof stored === 'string') {
    if (mustParse) stops.push(`${shown}: ${stored}`);
    return;
  }
  const { value } = stored;
  if (inPackage) {
    files.migrations.push(stored);
  } else if (atRefLocation || (isInRefsDirectory(root, path) && hasRefContent(value))) {
    files.refs.push(stored);
  } else if (isContract(value)) {
    if (value['formatVersion'] === undefined && value['schemaVersion'] === undefined) {
      if (name === 'contract.json') {
        const remedy =
          snapshotDirectoryHash(path) === undefined
            ? 'Emit it again with `prisma contract emit`, or restore it from version control'
            : 'Restore it from version control';
        files.unversioned.push(
          `${shown}: has neither "formatVersion" nor "schemaVersion", so no release of Prisma wrote it; the script leaves it alone. ${remedy}`,
        );
      }
      return;
    }
    files.contracts.push(stored);
  }
}

function isWalked(name: string): boolean {
  return !SKIPPED_DIRECTORIES.has(name) && !name.startsWith('.');
}

let ignoredByGit: (path: string) => boolean = () => false;

/** A test of whether git ignores a file or folder under `root`. Outside a git repository it ignores nothing, and so it does when git ignores `root` itself, which the user then named on purpose. */
function gitIgnores(root: string): (path: string) => boolean {
  const listed = spawnSync(
    'git',
    ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'],
    { cwd: root, encoding: 'utf8', maxBuffer: 2 ** 30 },
  );
  if (listed.status !== 0) return () => false;
  const ignored = new Set(
    listed.stdout
      .split('\0')
      .filter((path) => path !== '')
      .map((path) => path.replace(/\/$/, '')),
  );
  if (ignored.has('.')) return () => false;
  const bases = [root, realpathSync(root)];
  return (path) =>
    bases.some((base) => ignored.has(relative(base, path).split(sep).join('/'))) &&
    !isInMigrationsFolder(bases, path);
}

function readsAsRef(path: string): boolean {
  try {
    const value: unknown = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
    return isRecord(value) && hasRefContent(value);
  } catch {
    return false;
  }
}

/** Whether `dir` holds what Prisma writes to a migrations directory or to one of its spaces: the contract snapshot store, a migration package or a ref file. */
function holdsMigrationFiles(dir: string): boolean {
  return isMigrationsDirectory(dir) || holdsRef(dir);
}

function holdsRef(dir: string): boolean {
  const refs = join(dir, 'refs');
  const entries = listDirectory(refs);
  return (
    typeof entries !== 'string' &&
    entries.some((entry) => entry.isFile() && readsAsRef(join(refs, entry.name)))
  );
}

/** Whether `dir` holds what Prisma writes to a space of a migrations directory: a migration package or a ref file. The snapshot store sits beside the spaces, never in one. */
function holdsSpaceFiles(dir: string): boolean {
  return hasSubdirectory(dir, isMigrationPackage) || holdsRef(dir);
}

function isMigrationsFolder(dir: string): boolean {
  return (
    holdsMigrationFiles(dir) ||
    hasSubdirectory(dir, (path, name) => SPACE_ID.test(name) && holdsSpaceFiles(path))
  );
}

/** Whether `path`, or a folder it is in below the project root, is a migrations folder, whose files the script upgrades even when git ignores them: nothing else writes them again. */
function isInMigrationsFolder(bases: readonly string[], path: string): boolean {
  for (let dir = path; !bases.includes(dir) && dir !== dirname(dir); dir = dirname(dir))
    if (isDirectory(dir) && isMigrationsFolder(dir)) return true;
  return false;
}

/** Whether the walk from `realRoot` reaches `target`. */
function isReached(realRoot: string, target: string): boolean {
  const names = relative(realRoot, target).split(sep);
  return names.every(
    (name, index) => isWalked(name) && !ignoredByGit(join(realRoot, ...names.slice(0, index + 1))),
  );
}

function isInside(dir: string, path: string): boolean {
  return path === dir || path.startsWith(`${dir}${sep}`);
}

function visit(
  root: string,
  dir: string,
  files: ProjectFiles,
  stops: string[],
  checkLinks = true,
): void {
  const entries = listDirectory(dir);
  if (typeof entries === 'string') {
    stops.push(`${relative(root, dir) || '.'}: directory cannot be read (${entries})`);
    return;
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    const shown = relative(root, path);
    const isLeftover = entry.isDirectory()
      ? entry.name.startsWith('.') && entry.name.endsWith(REMOVED_SUFFIX)
      : entry.isFile() && entry.name.endsWith(TEMPORARY_SUFFIX);
    if (isLeftover) {
      files.leftovers.push(path);
      continue;
    }
    if (ignoredByGit(path)) continue;
    if (entry.isDirectory()) {
      if (isWalked(entry.name)) visit(root, path, files, stops, checkLinks);
    } else if (entry.isFile() && entry.name.endsWith('.json')) {
      classify(root, path, files, stops, shown);
    } else if (entry.isFile() && entry.name === 'migration.ts' && isMigrationPackage(dir)) {
      files.migrationTs.push(path);
    } else if (checkLinks && entry.isSymbolicLink()) {
      checkLink(root, path, entry.name, stops);
    }
  }
}

/** Stops on a symbolic link to stored files the walk does not reach, outside the project root or inside it where the walk skips, and on a link inside the root to a place the walk reads as another kind of file than at the link, or that holds a snapshot the walk would not rename through the link, and on a link inside the root into a snapshot directory, which the rename would leave pointing at nothing; the script does not follow links. A link to the root or a folder above it leads back to the project itself and stops the run only when it is a snapshot directory or its `contract.json` and a contract is read there. */
function checkLink(root: string, path: string, name: string, stops: string[]): void {
  let target: string;
  try {
    target = realpathSync(path);
  } catch {
    return;
  }
  const realRoot = realpathSync(root);
  const snapshotStop = `${relative(root, path)}: is a symbolic link to ${relative(realRoot, target) || '.'}, and holds a migration snapshot at the link; the script renames each snapshot directory to its new storage hash, and through a link the snapshot would keep its old name. Replace the link with what it points to`;
  if (holdsSnapshotContract(root, path)) {
    stops.push(snapshotStop);
    return;
  }
  if (isInside(target, realRoot)) return;
  const inside = isInside(realRoot, target);
  const reached = isReached(realRoot, target) && (isDirectory(target) || target.endsWith('.json'));
  const intoSnapshot = inside && isInSnapshotDirectory(realRoot, target);
  const reading = inside && reached ? linkReading(root, path, realRoot, target, name) : undefined;
  if (reading === 'snapshot') {
    stops.push(snapshotStop);
    return;
  }
  if (intoSnapshot) {
    stops.push(
      `${relative(root, path)}: is a symbolic link into the snapshot directory of ${relative(realRoot, target)}; the script renames each snapshot directory to its new storage hash, so the link would point at nothing. Replace the link with a copy of what it points to, or point it somewhere else`,
    );
    return;
  }
  if (reading !== undefined) {
    if (reading === 'alike') return;
    stops.push(
      `${relative(root, path)}: is a symbolic link to ${relative(realRoot, target)}, where the script does not read what it holds as it would at the link, such as a ref file it finds only in a refs folder; the script does not follow links. Replace the link with what it points to`,
    );
    return;
  }
  const probe = emptyFiles();
  const probeStops: string[] = [];
  const targetIsDirectory = isDirectory(target);
  if (targetIsDirectory) {
    if (!isWalked(name)) return;
    // The probe reports the stored files the link reaches directly; following its own links could loop between two folders that link to each other.
    visit(target, target, probe, probeStops, false);
  } else if (name.endsWith('.json')) {
    classify(dirname(target), target, probe, probeStops, name);
  }
  const holds =
    probe.contracts.length + probe.migrations.length + probe.refs.length + probeStops.length > 0;
  if (!holds) return;
  stops.push(
    inside
      ? `${relative(root, path)}: is a symbolic link to ${relative(realRoot, target)}, which the script skips, and which holds stored files; the script does not follow links. Replace the link with what it points to, or move ${relative(realRoot, target)} where the script walks`
      : `${relative(root, path)}: is a symbolic link to ${target}, outside the project, which holds stored files; the script does not follow links. Run it on ${target} as well, or replace the link with what it points to`,
  );
}

/** Whether the walk, which reaches the target of the link at `path`, reads the stored files there as it would at the link's own place. A link that holds a snapshot at the link that the target does not hold under the same hash reads as `snapshot`: the script renames a snapshot directory to the new hash, and renaming the target leaves the link's own name. */
function linkReading(
  root: string,
  path: string,
  realRoot: string,
  target: string,
  name: string,
): 'alike' | 'snapshot' | 'other' {
  const atLink = emptyFiles();
  const atTarget = emptyFiles();
  const stopsAtLink: string[] = [];
  const stopsAtTarget: string[] = [];
  if (isDirectory(target)) {
    if (!isWalked(name)) return 'alike';
    visit(root, path, atLink, stopsAtLink, false);
    visit(realRoot, target, atTarget, stopsAtTarget, false);
  } else if (name.endsWith('.json')) {
    classify(root, path, atLink, stopsAtLink, relative(root, path));
    classify(realRoot, target, atTarget, stopsAtTarget, relative(realRoot, target));
  }
  const snapshotAtTarget = new Map(
    atTarget.contracts.map((file) => [
      relative(target, file.path),
      snapshotDirectoryHash(file.path),
    ]),
  );
  const keepsSnapshot = (file: StoredText) => {
    const hash = snapshotDirectoryHash(file.path);
    return hash === undefined || snapshotAtTarget.get(relative(path, file.path)) === hash;
  };
  if (!atLink.contracts.every(keepsSnapshot)) return 'snapshot';
  const read = (files: ProjectFiles, stopped: readonly string[], prefix: string) => {
    const under = (file: string) => relative(prefix, file);
    return JSON.stringify({
      contracts: files.contracts.map((file) => under(file.path)),
      migrations: files.migrations.map((file) => under(file.path)),
      refs: files.refs.map((file) => under(file.path)),
      migrationTs: files.migrationTs.map(under),
      unversioned: files.unversioned.length,
      stops: stopped.length,
    });
  };
  return read(atLink, stopsAtLink, path) === read(atTarget, stopsAtTarget, target)
    ? 'alike'
    : 'other';
}

// ---------------------------------------------------------------------------
// Planning.

const KIND_LABEL: Record<HashKind, string> = {
  storage: 'storage hash',
  profile: 'profile hash',
  execution: 'execution hash',
};

interface StoredHashes {
  readonly storage: unknown;
  readonly profile: unknown;
  readonly execution: unknown;
}

function storedHashes(value: JsonRecord): StoredHashes {
  const storage = isRecord(value['storage']) ? value['storage'] : {};
  const execution = isRecord(value['execution']) ? value['execution'] : undefined;
  return {
    storage: storage['storageHash'],
    profile: value['profileHash'],
    execution: execution?.['executionHash'],
  };
}

function sectionsOf(value: JsonRecord): ContractSections | string {
  const family = value['targetFamily'];
  if (family !== 'sql' && family !== 'mongo')
    return `its family is ${JSON.stringify(family)}; the script knows the hash rules of the "sql" and "mongo" families only`;
  const target = value['target'];
  if (typeof target !== 'string') return 'it has no "target" string';
  const storage = isRecord(value['storage']) ? value['storage'] : {};
  const { storageHash: _storageHash, ...storageSection } = storage;
  const capabilities = capabilitiesOf(value, target);
  if (typeof capabilities === 'string') return capabilities;
  const executionValue = value['execution'];
  let execution: JsonRecord | undefined;
  if (isRecord(executionValue)) {
    const { executionHash: _executionHash, ...rest } = executionValue;
    execution = rest;
  }
  return { family, target, storage: storageSection, ...capabilities, execution };
}

interface ContractPlan {
  readonly file: StoredText;
  readonly sections: ContractSections;
  readonly oldHashes: HashSet;
  readonly newHashes: HashSet;
  readonly snapshotHash: string | undefined;
  /** The new storage hash of the contract the earlier release wrote from the same source. */
  readonly earlierReleaseStorageHash: string;
  /** The hash a MongoDB snapshot is named by when an earlier upgrade step rewrote its content and kept the hash. */
  readonly keptStorageHash: string | undefined;
}

class HashMap {
  readonly byKind: Record<Exclude<HashKind, 'profile'>, Map<string, string>> = {
    storage: new Map(),
    execution: new Map(),
  };
  /**
   * Each old profile hash and a new one it became. The old SQL profile hash covered no capabilities, so contracts of one target with different capabilities share an old value and get different new ones. No file but the contract and its `contract.d.ts` stores a profile hash, so it is replaced contract by contract and only reported here.
   */
  readonly profiles = new Set<string>();
  readonly all = new Map<string, string>();
  readonly newValues = new Set<string>();

  add(kind: HashKind, from: string, to: string, conflicts: string[]): void {
    if (kind === 'profile') {
      if (from !== to) this.profiles.add(`${from} -> ${to}`);
      return;
    }
    const known = this.all.get(from);
    if (known !== undefined && known !== to) {
      conflicts.push(`the hash ${from} maps to both ${known} and ${to}`);
      return;
    }
    this.newValues.add(to);
    if (from === to) return;
    this.all.set(from, to);
    this.byKind[kind].set(from, to);
  }

  /** The new value of `hash`, or undefined when `hash` is neither an old nor a new hash of a contract. */
  resolve(hash: string): string | undefined {
    return this.all.get(hash) ?? (this.newValues.has(hash) ? hash : undefined);
  }

  age(hash: string): 'old' | 'new' | 'unknown' {
    if (this.all.has(hash)) return 'old';
    return this.newValues.has(hash) ? 'new' : 'unknown';
  }
}

/**
 * A MongoDB snapshot may hold a storage hash its content does not give: the index-name and field-storage-name upgrade steps rewrote snapshots in place and kept their hashes, because database signatures, the ledger and migrations name a snapshot by its hash. Such a snapshot's directory name is the hash it was kept under. Its stored hash is that hash too, or already the new one when a run of this script stopped before it renamed the directory.
 */
function keptStorageHash(
  family: Family,
  snapshotHash: string | undefined,
  stored: unknown,
  oldHash: string | undefined,
  newHash: string | undefined,
): string | undefined {
  if (family !== 'mongo' || snapshotHash === undefined) return undefined;
  if (snapshotHash === oldHash || snapshotHash === newHash) return undefined;
  return stored === snapshotHash || stored === newHash ? snapshotHash : undefined;
}

function hashList(hashes: HashSet): string {
  const kinds = (['storage', 'profile', 'execution'] as const).filter(
    (kind) => hashes[kind] !== undefined,
  );
  const join = (items: readonly string[]) =>
    items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
  return `${join(kinds)} hashes to ${join(kinds.map((kind) => hashes[kind] ?? ''))}`;
}

interface ContractChecks {
  /** The project root the script upgrades. */
  readonly root: string;
  readonly stops: string[];
  /** Contracts the script leaves unchanged and reports, without refusing the project. */
  readonly left: string[];
  /** Snapshots whose profile or execution hash an earlier release wrote by other rules. */
  readonly notes: string[];
  /** Stale intermediate contracts the script leaves unchanged without counting them as problems. */
  readonly intermediate: string[];
  /** Every storage hash a migration, ref or snapshot names. */
  readonly named: ReadonlySet<string>;
}

function oldExecutionRefs(value: JsonRecord): readonly string[] {
  const execution = value['execution'];
  const mutations = isRecord(execution) ? execution['mutations'] : undefined;
  const defaults = isRecord(mutations) ? mutations['defaults'] : undefined;
  if (!Array.isArray(defaults)) return [];
  return defaults.flatMap((entry) => {
    const ref = isRecord(entry) ? entry['ref'] : undefined;
    if (!isRecord(ref) || !('table' in ref || 'column' in ref)) return [];
    return [`${String(ref['table'])}.${String(ref['column'])}`];
  });
}

function isIntermediateContract(path: string): boolean {
  const dir = dirname(path);
  return isMigrationPackage(dir) && existsSync(join(dir, 'migration.ts'));
}

/** The `node` command that runs the 8.0.0-rc.12 to 8.0.0-rc.13 script of this skill copy from `root`: relative to `root` when the copy is inside it. */
function renameExecutionRefKeysCommand(root: string): string {
  const upgrades = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
  const script = join(
    upgrades,
    '8.0.0-rc.12-to-8.0.0-rc.13/scripts/execution-ref-entry-field/rename-execution-ref-keys.ts',
  );
  const fromRoot = relative(realpathSync(root), script);
  const path = fromRoot.startsWith('..') || isAbsolute(fromRoot) ? script : fromRoot;
  return `node ${path.split(sep).join('/')}`;
}

function planOldExecutionRefs(
  file: StoredText,
  shown: string,
  oldRefs: readonly string[],
  checks: ContractChecks,
): void {
  const refs = `its execution.mutations.defaults refs name "table" and "column" (${oldRefs.join(', ')}), the keys from before 8.0.0-rc.13, which "entry" and "field" replaced`;
  const storage = storedHashes(file.value).storage;
  const isNamed = typeof storage === 'string' && checks.named.has(storage);
  if (snapshotDirectoryHash(file.path) === undefined && !isNamed) {
    if (isIntermediateContract(file.path)) checks.intermediate.push(shown);
    else
      checks.left.push(
        `${shown}: ${refs}. It is not a snapshot, and no migration, ref or snapshot names its hashes, so the script leaves it alone. If Prisma emits it, emit it again with \`prisma contract emit\`; otherwise rename those keys to "entry" and "field"`,
      );
    return;
  }
  const remedy = shown.split('/').includes('migrations')
    ? `Run the script of the 8.0.0-rc.12 to 8.0.0-rc.13 step \`execution-ref-entry-field\`, which renames the keys in every contract under a \`migrations\` folder, from the project root: \`${renameExecutionRefKeysCommand(checks.root)}\`. Then run this script again`
    : 'Emit it again with `prisma contract emit`, as the 8.0.0-rc.12 to 8.0.0-rc.13 step `execution-ref-entry-field` says, then run this script again';
  checks.stops.push(`${shown}: ${refs}. ${remedy}`);
}

function planContract(
  file: StoredText,
  shown: string,
  checks: ContractChecks,
): ContractPlan | undefined {
  const oldRefs = oldExecutionRefs(file.value);
  if (oldRefs.length > 0) {
    planOldExecutionRefs(file, shown, oldRefs, checks);
    return undefined;
  }
  const sections = sectionsOf(file.value);
  if (typeof sections === 'string') {
    checks.stops.push(`${shown}: ${sections}`);
    return undefined;
  }
  const stored = storedHashes(file.value);
  const snapshotHash = snapshotDirectoryHash(file.path);
  const oldHashes = storedOldHashes(sections, stored, snapshotHash);
  const newHashes = contractHashes(sections, newHash, {
    requiredCapabilities: sections.requiredCapabilities,
  });
  const kept = keptStorageHash(
    sections.family,
    snapshotHash,
    stored.storage,
    oldHashes.storage,
    newHashes.storage,
  );
  const problems: string[] = [];
  const stale: string[] = [];
  for (const kind of ['storage', 'profile', 'execution'] as const) {
    const value = stored[kind];
    const expectedOld = oldHashes[kind];
    if (expectedOld === undefined) continue;
    if (value === expectedOld || value === newHashes[kind]) continue;
    if (kind === 'storage' && kept !== undefined && value === kept) continue;
    if (value === undefined) problems.push(`it has no ${KIND_LABEL[kind]}`);
    else if (kind !== 'storage' && snapshotHash !== undefined) stale.push(KIND_LABEL[kind]);
    else
      problems.push(
        `its ${KIND_LABEL[kind]} ${JSON.stringify(value)} is not the one its content gives, ${expectedOld}`,
      );
  }
  if (
    snapshotHash !== undefined &&
    kept === undefined &&
    snapshotHash !== oldHashes.storage &&
    snapshotHash !== newHashes.storage
  )
    problems.push(
      `its snapshot directory is named ${snapshotHash}, which is not the storage hash its content gives, ${oldHashes.storage}`,
    );
  if (problems.length > 0) {
    const isNamed = typeof stored.storage === 'string' && checks.named.has(stored.storage);
    if (snapshotHash === undefined && !isNamed && isIntermediateContract(file.path))
      checks.intermediate.push(shown);
    else if (snapshotHash === undefined && !isNamed)
      checks.left.push(
        `${shown}: ${problems.join('; ')}. It is not a snapshot, and no migration, ref or snapshot names its hashes, so the script leaves it alone. If Prisma emits it, emit it again with \`prisma contract emit\`; otherwise set its ${hashList(newHashes)}, the hashes its content gives`,
      );
    else
      checks.stops.push(
        `${shown}: ${problems.join('; ')}. The file was edited by hand or comes from another release: restore it from version control${snapshotHash === undefined ? ', or emit it again,' : ''} and run the script again`,
      );
    return undefined;
  }
  if (stale.length > 0) checks.notes.push(`${shown} (${stale.join(' and ')})`);
  return {
    file,
    sections,
    oldHashes,
    newHashes,
    snapshotHash,
    earlierReleaseStorageHash: newStorageHashAsTheEarlierReleaseWrote(sections),
    keptStorageHash: kept,
  };
}

/**
 * Whether `prisma contract emit` wrote the contract with this release: it is not a snapshot, it has the `_generated` block that `prisma contract emit` writes, and it stores the new hash its content gives, not the old one. Its old hash is the one the earlier release computed for the same source. When the source holds a value the earlier release left out, its new hash differs from the new hash of the contract that release wrote, which is the one migrations and databases are at, whether or not a snapshot of it is left.
 */
function isEmittedByThisRelease(plan: ContractPlan, kind: HashKind): boolean {
  const to = plan.newHashes[kind];
  return (
    plan.snapshotHash === undefined &&
    Object.hasOwn(plan.file.value, '_generated') &&
    to !== plan.oldHashes[kind] &&
    storedHashes(plan.file.value)[kind] === to
  );
}

/** Every storage hash a migration's `from` or `to`, a ref, or a snapshot's directory name or stored hash names. */
function namedHashes(files: ProjectFiles): Set<string> {
  const named = new Set<string>();
  const add = (hash: unknown) => {
    if (typeof hash === 'string') named.add(hash);
  };
  for (const { value } of files.migrations) {
    add(value['from']);
    add(value['to']);
  }
  for (const { value } of files.refs) add(value['hash']);
  for (const { path, value } of files.contracts) {
    const snapshotHash = snapshotDirectoryHash(path);
    if (snapshotHash === undefined) continue;
    add(snapshotHash);
    add(storedHashes(value).storage);
  }
  return named;
}

/**
 * The hashes no contract of the project has that a migration links, through the `from` and `to` of other migrations, only to hashes that already have their new value. Prisma copies an extension's migrations into an application without a snapshot of each contract in between, and after `prisma contract emit` writes them again from an upgraded extension, they name those contracts by their new hashes.
 */
function unknownHashesAlreadyNew(migrations: readonly StoredText[], hashes: HashMap): Set<string> {
  const neighbours = new Map<string, string[]>();
  for (const { value } of migrations) {
    const ends = [value['from'], value['to']].filter(
      (hash): hash is string => typeof hash === 'string' && HASH.test(hash),
    );
    for (const hash of ends) if (!neighbours.has(hash)) neighbours.set(hash, []);
    const [from, to] = ends;
    if (from !== undefined && to !== undefined) {
      neighbours.get(from)?.push(to);
      neighbours.get(to)?.push(from);
    }
  }
  const alreadyNew = new Set<string>();
  const seen = new Set<string>();
  for (const start of neighbours.keys()) {
    if (seen.has(start)) continue;
    const component: string[] = [];
    const pending = [start];
    seen.add(start);
    for (let hash = pending.pop(); hash !== undefined; hash = pending.pop()) {
      component.push(hash);
      for (const next of neighbours.get(hash) ?? [])
        if (!seen.has(next)) {
          seen.add(next);
          pending.push(next);
        }
    }
    const ages = new Set(component.map((hash) => hashes.age(hash)));
    if (ages.has('new') && !ages.has('old'))
      for (const hash of component) if (hashes.age(hash) === 'unknown') alreadyNew.add(hash);
  }
  return alreadyNew;
}

/** `text` with each quoted occurrence of a key of `replacements` replaced by its value. */
function replaceQuoted(text: string, replacements: ReadonlyMap<string, string>): string {
  return text.replace(/"([0-9a-f]{64})"/g, (match: string, hash: string) => {
    const next = replacements.get(hash);
    return next === undefined ? match : `"${next}"`;
  });
}

function replaceTokens(text: string, replacements: ReadonlyMap<string, string>): string {
  return text.replace(
    /(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/g,
    (hash: string) => replacements.get(hash) ?? hash,
  );
}

function withHashes(value: JsonRecord, hashes: HashSet): JsonRecord {
  const storage = isRecord(value['storage']) ? value['storage'] : {};
  const execution = value['execution'];
  return {
    ...value,
    profileHash: hashes.profile ?? null,
    storage: { ...storage, storageHash: hashes.storage ?? null },
    ...(isRecord(execution) && hashes.execution !== undefined
      ? { execution: { ...execution, executionHash: hashes.execution } }
      : {}),
  };
}

/** Each hash the contract stores, the old hash its content gives, and a snapshot's directory name, mapped to the new hash its content gives. */
function storedReplacements(plan: ContractPlan): Map<string, string> {
  const stored = storedHashes(plan.file.value);
  const replacements = new Map<string, string>();
  for (const kind of ['storage', 'profile', 'execution'] as const) {
    const to = plan.newHashes[kind];
    if (to === undefined) continue;
    const from = [stored[kind], plan.oldHashes[kind]];
    if (kind === 'storage') from.push(plan.snapshotHash);
    for (const hash of from)
      if (typeof hash === 'string' && hash !== to) replacements.set(hash, to);
  }
  return replacements;
}

/** The contract file's text with its capabilities renamed and its stored hashes replaced by the new ones, or undefined when that edit would change anything else. */
function rewrittenContract(plan: ContractPlan): string | undefined {
  const { value, text } = plan.file;
  const replacements = storedReplacements(plan);
  if (replacements.size === 0 && !plan.sections.rewritesCapabilities) return text;
  const renamed = plan.sections.rewritesCapabilities
    ? withRequiredCapabilitiesText(text, plan.sections.requiredCapabilities)
    : text;
  if (renamed === undefined) return undefined;
  const next = replaceQuoted(renamed, replacements);
  const expected = withHashes(withRequiredCapabilities(value, plan.sections), plan.newHashes);
  return canonicalizeJson(JSON.parse(next)) === canonicalizeJson(expected) ? next : undefined;
}

function dtsPathOf(contractPath: string): string {
  return `${contractPath.slice(0, -'.json'.length)}.d.ts`;
}

const DTS_HASH = /\b(Storage|Profile|Execution)HashBase<\s*(['"])([0-9a-f]{64})\2\s*>/g;
const DTS_KIND: Record<string, HashKind> = {
  Storage: 'storage',
  Profile: 'profile',
  Execution: 'execution',
};

/** The `contract.d.ts` text with the contract's old hashes replaced, or a reason it cannot be. */
function rewrittenDts(text: string, plan: ContractPlan): string | { readonly problem: string } {
  const renamed = withRequiredCapabilitiesType(text, plan.sections.requiredCapabilities);
  const next = replaceTokens(renamed, storedReplacements(plan));
  const stale = [...next.matchAll(DTS_HASH)]
    .filter((match) => {
      const kind = DTS_KIND[match[1] ?? ''];
      return kind === undefined || plan.newHashes[kind] !== match[3];
    })
    .map((match) => match[0]);
  if (stale.length === 0) return next;
  return {
    problem: `names ${stale.join(', ')}, which is not a hash of the contract beside it; emit the contract again with \`prisma contract emit\`, or, for a snapshot, restore both files from version control`,
  };
}

interface Plan {
  readonly writes: Map<string, string>;
  readonly renames: [string, string][];
  readonly removals: string[];
  readonly notes: string[];
  readonly kept: string[];
  /** Contracts `prisma contract emit` wrote with this release before the script ran, whose old hash a snapshot maps to another new hash. */
  readonly emitted: string[];
  readonly merged: string[];
  /** Old snapshot directories removed because `prisma contract emit` already wrote their contract under its new storage hash. */
  readonly superseded: string[];
  /** Contracts whose capabilities the script writes as the list of keys `requiredCapabilities`. */
  readonly renamedCapabilities: string[];
  readonly intermediate: readonly string[];
  readonly problems: string[];
}

function main(args: readonly string[]): number {
  if (args.length > 1 || args.some((arg) => arg.startsWith('-'))) {
    process.stderr.write('Usage: node contract-hash-inputs.ts [project-root]\n');
    return 1;
  }
  const root = resolve(args[0] ?? process.cwd());
  if (!isDirectory(root)) {
    process.stderr.write(`${root}: not a directory\n`);
    return 1;
  }
  ignoredByGit = gitIgnores(root);
  const shown = (path: string) => relative(root, path).split(sep).join('/');
  const files = emptyFiles();
  const stops: string[] = [];
  visit(root, root, files, stops);
  if (stops.length > 0) return refuse(stops);

  const contracts: ContractPlan[] = [];
  const checks: ContractChecks = {
    root,
    stops,
    left: [...files.unversioned],
    notes: [],
    intermediate: [],
    named: namedHashes(files),
  };
  for (const file of files.contracts) {
    const plan = planContract(file, shown(file.path), checks);
    if (plan !== undefined) contracts.push(plan);
  }
  const hashes = new HashMap();
  const kept: string[] = [];
  const emittedFirst: { plan: ContractPlan; from: string; to: string }[] = [];
  for (const plan of contracts) {
    for (const kind of ['storage', 'profile', 'execution'] as const) {
      const from = plan.oldHashes[kind];
      const to = plan.newHashes[kind];
      if (from === undefined || to === undefined) continue;
      if (!isEmittedByThisRelease(plan, kind)) hashes.add(kind, from, to, stops);
      else if (kind === 'storage') emittedFirst.push({ plan, from, to });
    }
    const to = plan.newHashes.storage;
    if (plan.keptStorageHash === undefined || to === undefined) continue;
    hashes.add('storage', plan.keptStorageHash, to, stops);
    kept.push(`${shown(plan.file.path)} (${plan.keptStorageHash} -> ${to})`);
  }
  const emitted: string[] = [];
  for (const { plan, from, to } of emittedFirst) {
    const known = hashes.all.get(from);
    const databases = known ?? plan.earlierReleaseStorageHash;
    if (known === undefined) hashes.add('storage', from, databases, stops);
    hashes.newValues.add(to);
    if (databases !== to)
      emitted.push(`${shown(plan.file.path)} (${to}; without the value, ${databases})`);
  }
  if (stops.length > 0) return refuse(stops);

  const plan: Plan = {
    writes: new Map(),
    renames: [],
    removals: [],
    notes: checks.notes,
    kept,
    emitted,
    merged: [],
    superseded: [],
    renamedCapabilities: [],
    intermediate: checks.intermediate,
    problems: checks.left,
  };
  const alreadyNew = unknownHashesAlreadyNew(files.migrations, hashes);
  const newValueOf = (hash: string) =>
    hashes.resolve(hash) ?? (alreadyNew.has(hash) ? hash : undefined);
  planMigrations(files, hashes, newValueOf, plan, stops, shown);
  planRefs(files, newValueOf, plan, shown);
  planContracts(contracts, plan, stops, shown);
  if (stops.length > 0) return refuse(stops);
  for (const path of files.migrationTs) {
    const { text } = readText(path);
    const next = replaceTokens(text, hashes.byKind.storage);
    if (next !== text) plan.writes.set(path, next);
  }

  const written: string[] = [];
  try {
    for (const path of files.leftovers) rmSync(path, { recursive: true, force: true });
    for (const [path, text] of plan.writes) {
      const current = readText(path);
      if (current.text === text) continue;
      replaceFile(path, current.bom + text);
      written.push(path);
    }
    for (const dir of plan.removals) {
      const removed = join(dirname(dir), `.${basename(dir)}${REMOVED_SUFFIX}`);
      renameSync(dir, removed);
      rmSync(removed, { recursive: true, force: true });
    }
    for (const [from, to] of plan.renames) renameSync(from, to);
  } catch (error) {
    process.stderr.write(
      `${errorText(error)}; the upgrade stopped partway. Run the script again to finish it\n`,
    );
    return 1;
  }
  report(
    written.map((path) => shown(renamedPath(path, plan.renames))),
    plan,
    hashes,
    shown,
  );
  if (plan.problems.length === 0) return 0;
  process.stderr.write(`Left unchanged:\n${plan.problems.map((line) => `  ${line}\n`).join('')}`);
  return 1;
}

/** Writes the new text beside the file and renames it over the file, so a run that stops leaves each file either as it was or as it should be. */
function replaceFile(path: string, text: string): void {
  const temporary = `${path}${TEMPORARY_SUFFIX}`;
  writeFileSync(temporary, text);
  chmodSync(temporary, statSync(path).mode & 0o7777);
  renameSync(temporary, path);
}

function refuse(stops: readonly string[]): number {
  process.stderr.write(
    `Changed no file, because:\n${[...new Set(stops)].map((line) => `  ${line}\n`).join('')}`,
  );
  return 1;
}

/**
 * Plans each migration's new `from`, `to`, `ops.json` and `migrationHash`. The script writes a `migration.json` before the `ops.json` beside it, so a run that stopped between the two leaves a `migrationHash` that covers the new `ops.json`; such a migration is finished, not refused.
 */
function planMigrations(
  files: ProjectFiles,
  hashes: HashMap,
  newValueOf: (hash: string) => string | undefined,
  plan: Plan,
  stops: string[],
  shown: (path: string) => string,
): void {
  for (const file of files.migrations) {
    const { value, text } = file;
    const opsPath = join(dirname(file.path), 'ops.json');
    let opsText: string;
    let ops: Json;
    try {
      opsText = readText(opsPath).text;
      ops = JSON.parse(opsText);
    } catch (error) {
      stops.push(`${shown(opsPath)}: cannot be read as JSON (${errorText(error)})`);
      continue;
    }
    const stored = value['migrationHash'];
    const nextOpsText = replaceQuoted(opsText, hashes.byKind.storage);
    const opsLeftBehind =
      nextOpsText !== opsText && stored === computeMigrationHash(value, JSON.parse(nextOpsText));
    if (stored !== computeMigrationHash(value, ops) && !opsLeftBehind) {
      stops.push(
        `${shown(file.path)}: its "migrationHash" is not the hash of the migration; it was edited by hand. Restore it from version control, or plan the migration again, and run the script again`,
      );
      continue;
    }
    const next: JsonRecord = { ...value };
    const unknown: string[] = [];
    for (const field of ['from', 'to'] as const) {
      const hash = value[field];
      if (typeof hash !== 'string' || !HASH.test(hash)) continue;
      const resolved = newValueOf(hash);
      if (resolved === undefined) unknown.push(`its "${field}", ${hash}`);
      else next[field] = resolved;
    }
    if (unknown.length > 0) {
      plan.problems.push(
        `${shown(file.path)}: ${unknown.join(' and ')}, ${UNKNOWN_HASH} If the migration is in an extension's folder, migrations/<extension>/, Prisma copied it from the extension: delete its folder, and \`prisma contract emit\` writes it again from the upgraded extension. Otherwise restore the snapshot from version control and run the script again`,
      );
      continue;
    }
    if (next['from'] === value['from'] && next['to'] === value['to'] && nextOpsText === opsText)
      continue;
    const nextOps: Json = JSON.parse(nextOpsText);
    const migrationHash = computeMigrationHash(next, nextOps);
    next['migrationHash'] = migrationHash;
    const replacements = new Map<string, string>();
    for (const field of ['from', 'to', 'migrationHash'] as const) {
      const from = value[field];
      const to = next[field];
      if (typeof from === 'string' && typeof to === 'string' && from !== to)
        replacements.set(from, to);
    }
    const rewritten = replaceQuoted(text, replacements);
    if (canonicalizeJson(JSON.parse(rewritten)) !== canonicalizeJson(next)) {
      plan.problems.push(
        `${shown(file.path)}: could not be rewritten without changing other content; set "from", "to" and "migrationHash" by hand to ${JSON.stringify(next['from'])}, ${JSON.stringify(next['to'])} and "${migrationHash}"`,
      );
      continue;
    }
    plan.writes.set(file.path, rewritten);
    if (nextOpsText !== opsText) plan.writes.set(opsPath, nextOpsText);
  }
}

function planRefs(
  files: ProjectFiles,
  newValueOf: (hash: string) => string | undefined,
  plan: Plan,
  shown: (path: string) => string,
): void {
  for (const file of files.refs) {
    const hash = file.value['hash'];
    if (typeof hash !== 'string' || !HASH.test(hash)) continue;
    const resolved = newValueOf(hash);
    if (resolved === undefined) {
      plan.problems.push(
        `${shown(file.path)}: its "hash", ${hash}, ${UNKNOWN_HASH} If the ref is migrations/<extension>/refs/head.json, \`prisma contract emit\` writes it again from the upgraded extension. Otherwise set the ref again with \`prisma migration ref set\` after the upgrade`,
      );
      continue;
    }
    if (resolved !== hash)
      plan.writes.set(file.path, replaceQuoted(file.text, new Map([[hash, resolved]])));
  }
}

function planContracts(
  contracts: readonly ContractPlan[],
  plan: Plan,
  stops: string[],
  shown: (path: string) => string,
): void {
  const targets = new Map<string, string>();
  const storageHashByPath = new Map(
    contracts.map((contract) => [contract.file.path, contract.newHashes.storage]),
  );
  for (const contract of contracts) {
    const path = contract.file.path;
    const text = rewrittenContract(contract);
    if (text === undefined) {
      const problem = `${shown(path)}: could not be rewritten without changing other content; ${contract.sections.rewritesCapabilities ? `replace its capabilities by "requiredCapabilities": ${JSON.stringify(contract.sections.requiredCapabilities)}, and ` : ''}set its storage, profile and execution hashes by hand to ${[contract.newHashes.storage, contract.newHashes.profile, contract.newHashes.execution].filter((hash) => hash !== undefined).join(', ')}`;
      const renamesSnapshot =
        contract.snapshotHash !== undefined &&
        contract.newHashes.storage !== undefined &&
        contract.snapshotHash !== contract.newHashes.storage;
      // Migrations and refs would be given the new hash of a snapshot directory that keeps its old name.
      if (renamesSnapshot) stops.push(problem);
      else plan.problems.push(problem);
      continue;
    }
    // The declaration is written first: until the contract is rewritten, a run that stops between the two can still read the old hashes from it.
    const dtsPath = dtsPathOf(path);
    let dtsText: string | undefined;
    if (existsSync(dtsPath)) {
      const dts = rewrittenDts(readText(dtsPath).text, contract);
      if (typeof dts === 'string') {
        plan.writes.set(dtsPath, dts);
        dtsText = dts;
      } else {
        plan.problems.push(`${shown(dtsPath)}: ${dts.problem}`);
      }
    }
    plan.writes.set(path, text);
    if (contract.sections.rewritesCapabilities) plan.renamedCapabilities.push(path);
    const from = contract.snapshotHash;
    const to = contract.newHashes.storage;
    if (from === undefined || to === undefined || from === to) continue;
    const oldDir = dirname(path);
    const newDir = join(dirname(oldDir), to);
    const content = snapshotContent(oldDir, text, dtsText);
    const planned = targets.get(newDir);
    if (planned !== undefined || existsSync(newDir)) {
      const existing = planned ?? snapshotContent(newDir, undefined, undefined);
      if (existing !== content) {
        const existingHash = storageHashByPath.get(join(newDir, 'contract.json'));
        if (planned === undefined && existingHash === to) {
          plan.writes.delete(path);
          plan.writes.delete(join(oldDir, 'contract.d.ts'));
          plan.removals.push(oldDir);
          plan.superseded.push(`${shown(oldDir)} (kept ${shown(newDir)}/)`);
          continue;
        }
        stops.push(
          `${shown(oldDir)}: becomes snapshots/${to}/, which already exists with other content. Compare the two directories, keep the right one, and run the script again`,
        );
        continue;
      }
      plan.writes.delete(path);
      plan.writes.delete(join(oldDir, 'contract.d.ts'));
      plan.removals.push(oldDir);
      plan.merged.push(`${shown(oldDir)}, the same as snapshots/${to}/`);
      continue;
    }
    targets.set(newDir, content);
    plan.renames.push([oldDir, newDir]);
  }
}

/** The files of a snapshot directory, with `contract.json` and `contract.d.ts` as they will be written, for comparing two directories. */
function snapshotContent(
  dir: string,
  contractJson: string | undefined,
  dts: string | undefined,
): string {
  const entries = listDirectory(dir);
  if (typeof entries === 'string') return '';
  const files = entries
    .filter((entry) => entry.isFile() && !entry.name.endsWith(TEMPORARY_SUFFIX))
    .map((entry) => {
      const path = join(dir, entry.name);
      const text =
        entry.name === 'contract.json' && contractJson !== undefined
          ? contractJson
          : entry.name === 'contract.d.ts' && dts !== undefined
            ? dts
            : readText(path).text;
      return [entry.name, text];
    });
  return JSON.stringify(files);
}

/** Where `path` is after its snapshot directory was renamed. */
function renamedPath(path: string, renames: readonly [string, string][]): string {
  for (const [from, to] of renames) if (isInside(from, path)) return to + path.slice(from.length);
  return path;
}

function report(
  written: readonly string[],
  plan: Plan,
  hashes: HashMap,
  shown: (path: string) => string,
): void {
  const lines: string[] = [];
  if (written.length === 0 && plan.renames.length === 0 && plan.removals.length === 0) {
    lines.push(
      plan.problems.length === 0
        ? 'Every stored hash already has the value this release computes; nothing changed.'
        : 'Changed no file.',
    );
  } else {
    lines.push(`Rewrote ${written.length} ${written.length === 1 ? 'file' : 'files'}:`);
    lines.push(...[...written].sort(compareCodeUnits).map((path) => `  ${path}`));
    if (plan.renames.length > 0) {
      lines.push('Renamed snapshot directories:');
      lines.push(...plan.renames.map(([from, to]) => `  ${shown(from)} -> ${basename(to)}`));
    }
    for (const kind of ['storage', 'profile', 'execution'] as const) {
      const changed =
        kind === 'profile'
          ? [...hashes.profiles]
          : [...hashes.byKind[kind]].map(([from, to]) => `${from} -> ${to}`);
      if (changed.length === 0) continue;
      lines.push(
        `${KIND_LABEL[kind][0]?.toUpperCase()}${KIND_LABEL[kind].slice(1)}es (old -> new):`,
      );
      lines.push(...changed.sort(compareCodeUnits).map((pair) => `  ${pair}`));
    }
  }
  if (plan.kept.length > 0)
    lines.push(
      'MongoDB snapshots whose content an earlier upgrade step rewrote without changing their storage hash. They now have the storage hash their content gives, and so does every file that names them:',
      ...plan.kept.map((note) => `  ${note}`),
    );
  if (plan.emitted.length > 0)
    lines.push(
      'Contracts `prisma contract emit` already wrote with this release, left as they are. The contract source holds a value the earlier release left out of `contract.json`, so the databases were built without it. Each line gives the emitted storage hash, then the new storage hash of the contract without the value, which every migration, ref and snapshot that named the old hash now names. The upgrade instructions say what to do, under "When the emitted contract gets a different storage hash":',
      ...plan.emitted.map((note) => `  ${note}`),
    );
  if (plan.notes.length > 0)
    lines.push(
      "Snapshots whose profile or execution hash an earlier release wrote by other rules, which no version of the files corrects. They now have the hashes their content gives, so `prisma db sign <contract reference>`, which copies a snapshot's profile hash into the database's contract signature, copies the right one:",
      ...plan.notes.map((note) => `  ${note}`),
    );
  if (plan.merged.length > 0)
    lines.push(
      'Snapshot directories that held the same contract as another one, and were removed:',
      ...plan.merged.map((note) => `  ${note}`),
    );
  const renamed = plan.renamedCapabilities
    .filter((path) => plan.writes.has(path))
    .map((path) => shown(renamedPath(path, plan.renames)))
    .sort(compareCodeUnits);
  if (renamed.length > 0)
    lines.push(
      'Contracts whose capabilities became "requiredCapabilities", a sorted list of keys, each prefixed by who provides it: `db.` for the database, `conn.` for the connection. A contract no longer lists the capabilities nothing reads:',
      ...renamed.map((path) => `  ${path}`),
    );
  if (plan.superseded.length > 0)
    lines.push(
      'Snapshot directories whose new name already held a snapshot with the same storage hash, which `prisma contract emit` wrote with this release. The script kept that snapshot unchanged and removed the old directory:',
      ...plan.superseded.map((note) => `  ${note}`),
    );
  if (plan.intermediate.length > 0)
    lines.push(
      'Intermediate contracts, left as they are. Each sits beside the `migration.ts` of a data migration, which reads it to type its queries. Their hashes are not the ones their content gives, or their execution default refs have the keys from before 8.0.0-rc.13, but only that `migration.ts` reads them, and it is not run again after this upgrade, so the script does not change them:',
      ...[...plan.intermediate].sort(compareCodeUnits).map((path) => `  ${path}`),
    );
  process.stdout.write(`${lines.join('\n')}\n`);
}

process.exitCode = main(process.argv.slice(2));
