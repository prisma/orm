#!/usr/bin/env node
/**
 * Renames the namespace id `__unbound__` to `unbound` in every file Prisma stores in a project, and gives each contract whose content changes the hashes this release computes for it.
 *
 * The late-binding namespace, the one a model declared without a schema lands in on SQLite, MySQL, MariaDB and MongoDB, and the one PSL writes as `namespace unbound { … }`, had the id `__unbound__` in `contract.json`, in `contract.d.ts` and in the operations of a migration. It now has the id `unbound` everywhere. The id is part of the storage section, so the storage hash of every contract that has the namespace changes, and so does the execution hash of one whose default generators name it.
 *
 * Usage: node unbound-namespace-id.ts [project-root]
 *
 * The project root defaults to the working directory. The script reads and writes files only; it needs no database. It walks the root, skipping `node_modules`, `dist`, `build` and directories whose name starts with a dot, and finds: a contract by its content (`targetFamily` and `storage`) in any `*.json` file, with the `contract.d.ts` beside it; a migration by a `migration.json` with an `ops.json` beside it, and the `migration.ts` in the same directory; and a ref file, a `*.json` file with a `hash` anywhere under a `refs` directory.
 *
 * First it checks every contract that has the namespace `__unbound__`: its stored storage and execution hashes, and a snapshot's directory name, must be the hashes its content gives, and `__unbound__` may appear only as a namespace id (a key of `namespaces`, or the value of `namespace`, `namespaceId`, `schema` or `id`). It checks each migration's `migrationHash` the same way. If a check fails, it changes no file, prints one line per problem and exits 1.
 *
 * Otherwise it rewrites, editing each file's text so every other byte stays, and replacing each file in one rename: in every contract and `contract.d.ts`, the namespace id and the hashes; each snapshot directory's name; in every `ops.json`, the namespace id and the storage hashes a data migration's query plans carry; `from`, `to` and `migrationHash` in every `migration.json`; `hash` in every ref file; and in every `migration.ts`, the namespace id and the storage hashes of its snapshot imports. A storage hash no contract of the project has can be neither rewritten nor known to stay the same. An extension's copy of its migration, in `migrations/<extension>/` (beside `migrations/snapshots/`, with `refs/head.json`) with no `migration.ts`, that names such a hash is removed, because `prisma contract emit` writes it again from the upgraded extension; that extension's `refs/head.json` is left for the emit, which always writes it again. Any other migration or ref that names such a hash is reported, left unchanged, and makes the script exit 1. A snapshot whose directory is not named by its storage hash, while its stored storage hash is the hash of its content, such as one a stopped run rewrote, has its directory renamed, and the migrations and refs that name the old hash follow. A second run changes nothing, and a run that stops partway can be run again to finish.
 *
 * The hash rules, the families' normal forms of storage and the migration hash rule are copied from Prisma's packages, because a project's strict `node_modules` does not expose them.
 */
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

type Json = null | boolean | number | string | Json[] | JsonRecord;
interface JsonRecord {
  [key: string]: Json;
}

type Family = 'sql' | 'mongo';

const OLD_ID = '__unbound__';
const NEW_ID = 'unbound';
const NAMESPACE_ID_FIELDS = new Set(['namespace', 'namespaceId', 'schema', 'id']);
const SKIPPED_DIRECTORIES = new Set(['node_modules', 'dist', 'build']);
const HASH = /^[0-9a-f]{64}$/;
const BYTE_ORDER_MARK = '﻿';
const TEMPORARY_SUFFIX = '.unbound-namespace-id-tmp';
const REMOVED_SUFFIX = '.unbound-namespace-id-removed';
const APP_SPACE = 'app';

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
// The families' normal form of storage. The canonicalizer leaves out no value; each family leaves out only the fields it names, and orders the lists whose order has no meaning.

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

function compareByName(a: Json, b: Json): number {
  const nameA = isRecord(a) && typeof a['name'] === 'string' ? a['name'] : '';
  const nameB = isRecord(b) && typeof b['name'] === 'string' ? b['name'] : '';
  return compareCodeUnits(nameA, nameB);
}

function compareByNameThenContent(a: Json, b: Json): number {
  return compareByName(a, b) || compareCodeUnits(canonicalizeJson(a), canonicalizeJson(b));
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

function normalStorageWith(entriesOf: Normalize): Normalize {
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

const NORMAL_STORAGE: Record<Family, Normalize> = {
  sql: sqlNormalStorage,
  mongo: normalStorageWith(mongoEntries),
};

/** The hash of a contract section: the section alone, under its own key, with no value left out but the defaults the family names in its storage. */
function sectionHash(family: Family, section: JsonRecord): string {
  const storage = section['storage'];
  const normal = isRecord(storage)
    ? { ...section, storage: NORMAL_STORAGE[family](storage) }
    : section;
  return sha256(JSON.stringify(sortKeys(normal), null, 2));
}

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

function computeMigrationHash(metadata: JsonRecord, ops: Json): string {
  const { migrationHash: _migrationHash, formatVersion: _formatVersion, ...rest } = metadata;
  const parts = [canonicalizeJson(rest), canonicalizeJson(ops)].map(sha256);
  return sha256(canonicalizeJson(parts));
}

interface ContractHashes {
  readonly storage: string;
  readonly execution: string | undefined;
}

/** The storage and execution hashes the contract's content gives, or why they cannot be computed. */
function hashesOf(value: JsonRecord): ContractHashes | string {
  const family = value['targetFamily'];
  if (family !== 'sql' && family !== 'mongo')
    return `its family is ${JSON.stringify(family)}; the script knows the hash rules of the "sql" and "mongo" families only`;
  const storage = isRecord(value['storage']) ? value['storage'] : {};
  const { storageHash: _storageHash, ...storageSection } = storage;
  const execution = value['execution'];
  let executionHash: string | undefined;
  if (isRecord(execution)) {
    const { executionHash: _executionHash, ...executionSection } = execution;
    executionHash = sectionHash(family, { execution: executionSection });
  }
  return {
    storage: sectionHash(family, { storage: withoutNamespaceKinds(storageSection) }),
    execution: executionHash,
  };
}

function storedHashesOf(value: JsonRecord): {
  readonly storage: unknown;
  readonly execution: unknown;
} {
  const storage = isRecord(value['storage']) ? value['storage'] : {};
  const execution = isRecord(value['execution']) ? value['execution'] : undefined;
  return { storage: storage['storageHash'], execution: execution?.['executionHash'] };
}

// ---------------------------------------------------------------------------
// The namespace id.

/** `value` with `__unbound__` renamed to `unbound` where it is a namespace id: a key of a `namespaces` object, or the value of `namespace`, `namespaceId`, `schema` or `id`. */
function renamedNamespaceIds(value: Json, parentKey = ''): Json {
  if (Array.isArray(value)) return value.map((item) => renamedNamespaceIds(item, parentKey));
  if (!isRecord(value)) return value;
  const next: JsonRecord = {};
  for (const [key, child] of Object.entries(value)) {
    const renamedKey = parentKey === 'namespaces' && key === OLD_ID ? NEW_ID : key;
    const renamedChild =
      child === OLD_ID && NAMESPACE_ID_FIELDS.has(key) ? NEW_ID : renamedNamespaceIds(child, key);
    defineOwn(next, renamedKey, renamedChild);
  }
  return next;
}

function holdsOldId(value: Json): boolean {
  return canonicalizeJson(value) !== canonicalizeJson(renamedNamespaceIds(value));
}

/** Whether a `namespaces` object holds both `__unbound__` and `unbound`, which one id cannot replace. */
function holdsBothIds(value: Json): boolean {
  if (Array.isArray(value)) return value.some(holdsBothIds);
  if (!isRecord(value)) return false;
  const namespaces = value['namespaces'];
  if (isRecord(namespaces) && OLD_ID in namespaces && NEW_ID in namespaces) return true;
  return Object.values(value).some(holdsBothIds);
}

/** The JSON text with each quoted `__unbound__` replaced, or why it cannot be: it is also somewhere that is not a namespace id. */
function renamedJsonText(text: string, value: Json): string | { readonly problem: string } {
  if (holdsBothIds(value))
    return {
      problem: `has namespaces with both ids "${OLD_ID}" and "${NEW_ID}"; merge them by hand, keeping "${NEW_ID}", and run the script again`,
    };
  const next = text.replaceAll(`"${OLD_ID}"`, `"${NEW_ID}"`);
  if (canonicalizeJson(JSON.parse(next)) === canonicalizeJson(renamedNamespaceIds(value)))
    return next;
  return {
    problem: `holds "${OLD_ID}" somewhere other than a namespace id, which the script does not change; replace the namespace ids by hand and run the script again`,
  };
}

/** `text` with each quoted occurrence of a hash in `replacements` replaced by its value. */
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

/** `migration.ts` and `contract.d.ts` text with each quoted `__unbound__`, and each `__unbound__` used as a property name, replaced. */
function renamedSourceText(text: string): string {
  return text.replace(/(['"])__unbound__\1/g, `$1${NEW_ID}$1`).replace(/\b__unbound__\b/g, NEW_ID);
}

// ---------------------------------------------------------------------------
// Finding stored files.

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
  readonly links: string[];
  readonly leftovers: string[];
}

function readText(path: string): { readonly bom: string; readonly text: string } {
  const raw = readFileSync(path, 'utf8');
  return raw.startsWith(BYTE_ORDER_MARK)
    ? { bom: BYTE_ORDER_MARK, text: raw.slice(BYTE_ORDER_MARK.length) }
    : { bom: '', text: raw };
}

function readStored(path: string): StoredText | undefined {
  const { bom, text } = readText(path);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  return isRecord(value) ? { path, bom, text, value } : undefined;
}

function isContract(value: JsonRecord): boolean {
  return typeof value['targetFamily'] === 'string' && isRecord(value['storage']);
}

function walk(dir: string, files: ProjectFiles, inRefs = false): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.name.endsWith(TEMPORARY_SUFFIX) || entry.name.endsWith(REMOVED_SUFFIX)) {
      files.leftovers.push(path);
      continue;
    }
    if (entry.isSymbolicLink()) {
      files.links.push(path);
      continue;
    }
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRECTORIES.has(entry.name) && !entry.name.startsWith('.'))
        walk(path, files, inRefs || entry.name === 'refs');
      continue;
    }
    if (!entry.isFile()) continue;
    if (entry.name === 'migration.ts' && existsSync(join(dir, 'migration.json'))) {
      files.migrationTs.push(path);
      continue;
    }
    if (!entry.name.endsWith('.json')) continue;
    const stored = readStored(path);
    if (stored === undefined) continue;
    if (isContract(stored.value)) files.contracts.push(stored);
    else if (entry.name === 'migration.json' && existsSync(join(dir, 'ops.json')))
      files.migrations.push(stored);
    else if (inRefs && typeof stored.value['hash'] === 'string') files.refs.push(stored);
  }
}

/** The hash a snapshot's directory is named by, when `path` is the `contract.json` of a snapshot. */
function snapshotDirectoryHash(path: string): string | undefined {
  const dir = dirname(path);
  if (basename(path) !== 'contract.json' || basename(dirname(dir)) !== 'snapshots')
    return undefined;
  const name = basename(dir);
  return HASH.test(name) ? name : undefined;
}

// ---------------------------------------------------------------------------
// Planning.

interface Plan {
  readonly writes: Map<string, string>;
  readonly renames: [string, string][];
  readonly removals: string[];
  /** Problems that stop the run before it changes any file. */
  readonly stops: string[];
  /** Extension migration copies the emit writes again from the upgraded extension. */
  readonly extensionCopies: string[];
  /** Files left unchanged, which make the script exit 1 after it upgrades the rest. */
  readonly left: string[];
  /** Each old storage or execution hash, and the new one. */
  readonly hashes: Map<string, string>;
  /** Every storage hash a contract of the project has now or will have. */
  readonly known: Set<string>;
}

function addHash(plan: Plan, from: string, to: string): void {
  const known = plan.hashes.get(from);
  if (known !== undefined && known !== to) {
    plan.stops.push(`the hash ${from} becomes both ${known} and ${to}`);
    return;
  }
  if (from !== to) plan.hashes.set(from, to);
}

const DTS_HASH = /\b(Storage|Execution)HashBase<\s*(['"])([0-9a-f]{64})\2\s*>/g;

function planContract(file: StoredText, plan: Plan, shown: (path: string) => string): void {
  const { value, text, path } = file;
  const current = hashesOf(value);
  if (typeof current === 'string') {
    if (holdsOldId(value)) plan.stops.push(`${shown(path)}: ${current}`);
    return;
  }
  if (!holdsOldId(value)) {
    plan.known.add(current.storage);
    planRenameLeftBehind(file, current.storage, plan, shown);
    return;
  }
  const stored = storedHashesOf(value);
  const snapshotHash = snapshotDirectoryHash(path);
  const mismatches = [
    stored.storage !== current.storage ? 'storage' : undefined,
    stored.execution !== undefined && stored.execution !== current.execution
      ? 'execution'
      : undefined,
  ].filter((kind) => kind !== undefined);
  if (mismatches.length > 0) {
    plan.stops.push(
      `${shown(path)}: its ${mismatches.join(' and ')} hash is not the hash of its content, so it was edited by hand or comes from another release. Restore it from version control, or emit it again with \`prisma contract emit\` if it is the emitted contract, and run the script again`,
    );
    return;
  }
  if (snapshotHash !== undefined && snapshotHash !== current.storage) {
    plan.stops.push(
      `${shown(path)}: its directory is named ${snapshotHash}, which is not its storage hash ${current.storage}. Restore the snapshot from version control and run the script again`,
    );
    return;
  }
  const renamed = renamedJsonText(text, value);
  if (typeof renamed !== 'string') {
    plan.stops.push(`${shown(path)}: ${renamed.problem}`);
    return;
  }
  const next = hashesOf(JSON.parse(renamed));
  if (typeof next === 'string') {
    plan.stops.push(`${shown(path)}: ${next}`);
    return;
  }
  const replacements = new Map<string, string>([[current.storage, next.storage]]);
  if (current.execution !== undefined && next.execution !== undefined)
    replacements.set(current.execution, next.execution);
  for (const [from, to] of replacements) addHash(plan, from, to);
  plan.known.add(current.storage);
  plan.known.add(next.storage);
  const dtsPath = `${path.slice(0, -'.json'.length)}.d.ts`;
  if (existsSync(dtsPath)) {
    const dts = replaceTokens(renamedSourceText(readText(dtsPath).text), replacements);
    const stale = [...dts.matchAll(DTS_HASH)]
      .filter((match) =>
        match[1] === 'Storage' ? match[3] !== next.storage : match[3] !== next.execution,
      )
      .map((match) => match[0]);
    if (stale.length > 0) {
      plan.left.push(
        `${shown(dtsPath)}: names ${stale.join(', ')}, which is not a hash of the contract beside it; emit the contract again with \`prisma contract emit\`, or, for a snapshot, restore both files from version control`,
      );
    } else {
      plan.writes.set(dtsPath, dts);
    }
  }
  plan.writes.set(path, replaceQuoted(renamed, replacements));

  if (snapshotHash === undefined || snapshotHash === next.storage) return;
  const oldDir = dirname(path);
  const newDir = join(dirname(oldDir), next.storage);
  if (!existsSync(newDir)) {
    plan.renames.push([oldDir, newDir]);
    return;
  }
  const existing = readStored(join(newDir, 'contract.json'));
  const written = plan.writes.get(path) ?? '';
  if (
    existing !== undefined &&
    canonicalizeJson(existing.value) === canonicalizeJson(JSON.parse(written))
  ) {
    plan.writes.delete(path);
    plan.writes.delete(join(oldDir, 'contract.d.ts'));
    plan.removals.push(oldDir);
    return;
  }
  plan.stops.push(
    `${shown(oldDir)}: becomes snapshots/${next.storage}/, which already exists with other content. Compare the two directories, keep the right one, and run the script again`,
  );
}

/** A snapshot a run that stopped partway already rewrote, whose directory still has the name of its old storage hash: the directory is renamed, and the old hash maps to the new one for the migrations and refs that still name it. */
function planRenameLeftBehind(
  file: StoredText,
  storageHash: string,
  plan: Plan,
  shown: (path: string) => string,
): void {
  const snapshotHash = snapshotDirectoryHash(file.path);
  if (snapshotHash === undefined || snapshotHash === storageHash) return;
  if (storedHashesOf(file.value).storage !== storageHash) return;
  const oldDir = dirname(file.path);
  const newDir = join(dirname(oldDir), storageHash);
  addHash(plan, snapshotHash, storageHash);
  if (!existsSync(newDir)) {
    plan.renames.push([oldDir, newDir]);
    return;
  }
  const existing = readStored(join(newDir, 'contract.json'));
  if (existing !== undefined && canonicalizeJson(existing.value) === canonicalizeJson(file.value)) {
    plan.removals.push(oldDir);
    return;
  }
  plan.stops.push(
    `${shown(oldDir)}: becomes snapshots/${storageHash}/, which already exists with other content. Compare the two directories, keep the right one, and run the script again`,
  );
}

/** Whether `spaceDir` is an extension's folder in a project's migrations: not the application's, beside the project's `snapshots/`, with the head ref `prisma contract emit` writes. An extension package's own `migrations/` folder has its snapshots inside it, so it is not one. */
function isExtensionSpace(spaceDir: string): boolean {
  return (
    basename(spaceDir) !== APP_SPACE &&
    existsSync(join(spaceDir, 'refs', 'head.json')) &&
    existsSync(join(dirname(spaceDir), 'snapshots'))
  );
}

/** Whether `dir` is a migration Prisma copied from an extension into the project: it has no `migration.ts`, in an extension's folder. */
function isExtensionCopy(dir: string): boolean {
  return !existsSync(join(dir, 'migration.ts')) && isExtensionSpace(dirname(dir));
}

/** Whether `path` is the head ref of an extension's folder, which `prisma contract emit` writes again on every run. */
function isExtensionHeadRef(path: string): boolean {
  const refs = dirname(path);
  return (
    basename(path) === 'head.json' && basename(refs) === 'refs' && isExtensionSpace(dirname(refs))
  );
}

const UNKNOWN_HASH =
  'is a storage hash no contract or snapshot in the project has, so the script cannot tell its new value.';

function planMigration(file: StoredText, plan: Plan, shown: (path: string) => string): void {
  const { value, text, path } = file;
  const opsPath = join(dirname(path), 'ops.json');
  const { bom: _bom, text: opsText } = readText(opsPath);
  let ops: Json;
  try {
    ops = JSON.parse(opsText);
  } catch (error) {
    plan.stops.push(`${shown(opsPath)}: cannot be read as JSON (${String(error)})`);
    return;
  }
  const renamedOps = holdsOldId(ops) ? renamedJsonText(opsText, ops) : opsText;
  if (typeof renamedOps !== 'string') {
    plan.stops.push(`${shown(opsPath)}: ${renamedOps.problem}`);
    return;
  }
  const nextOpsText = replaceQuoted(renamedOps, plan.hashes);
  const stored = value['migrationHash'];
  const opsLeftBehind =
    nextOpsText !== opsText && stored === computeMigrationHash(value, JSON.parse(nextOpsText));
  if (stored !== computeMigrationHash(value, ops) && !opsLeftBehind) {
    plan.stops.push(
      `${shown(path)}: its "migrationHash" is not the hash of the migration; it was edited by hand. Restore it from version control and run the script again`,
    );
    return;
  }
  const next: JsonRecord = { ...value };
  const unknown: string[] = [];
  for (const field of ['from', 'to'] as const) {
    const hash = value[field];
    if (typeof hash !== 'string' || !HASH.test(hash)) continue;
    const resolved = plan.hashes.get(hash);
    if (resolved !== undefined) next[field] = resolved;
    else if (!plan.known.has(hash)) unknown.push(`its "${field}", ${hash}`);
  }
  if (unknown.length > 0 && plan.hashes.size > 0) {
    if (isExtensionCopy(dirname(path))) {
      plan.extensionCopies.push(dirname(path));
      return;
    }
    plan.left.push(
      `${shown(path)}: ${unknown.join(' and ')}, ${UNKNOWN_HASH} Restore the snapshot from version control and run the script again`,
    );
    return;
  }
  if (next['from'] === value['from'] && next['to'] === value['to'] && nextOpsText === opsText)
    return;
  const migrationHash = computeMigrationHash(next, JSON.parse(nextOpsText));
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
    plan.left.push(
      `${shown(path)}: could not be rewritten without changing other content; set "from", "to" and "migrationHash" by hand to ${JSON.stringify(next['from'])}, ${JSON.stringify(next['to'])} and "${migrationHash}"`,
    );
    return;
  }
  plan.writes.set(path, rewritten);
  if (nextOpsText !== opsText) plan.writes.set(opsPath, nextOpsText);
}

function planRef(file: StoredText, plan: Plan, shown: (path: string) => string): void {
  const hash = file.value['hash'];
  if (typeof hash !== 'string' || !HASH.test(hash)) return;
  const resolved = plan.hashes.get(hash);
  if (resolved !== undefined) {
    plan.writes.set(file.path, replaceQuoted(file.text, new Map([[hash, resolved]])));
    return;
  }
  if (!plan.known.has(hash) && plan.hashes.size > 0 && !isExtensionHeadRef(file.path))
    plan.left.push(
      `${shown(file.path)}: its "hash", ${hash}, ${UNKNOWN_HASH} Set the ref again with \`prisma migration ref set\` after the upgrade`,
    );
}

// ---------------------------------------------------------------------------
// Running.

/** Writes the new text beside the file and renames it over the file, so a run that stops leaves each file either as it was or as it should be. */
function replaceFile(path: string, text: string): void {
  const temporary = `${path}${TEMPORARY_SUFFIX}`;
  writeFileSync(temporary, text);
  chmodSync(temporary, statSync(path).mode & 0o7777);
  renameSync(temporary, path);
}

/** Renames the directory to a leftover name first, so a run that stops partway leaves it whole or marked for the next run to delete. */
function removeDirectory(dir: string): void {
  const removed = join(dirname(dir), `.${basename(dir)}${REMOVED_SUFFIX}`);
  renameSync(dir, removed);
  rmSync(removed, { recursive: true, force: true });
}

function main(args: readonly string[]): number {
  if (args.length > 1 || args.some((arg) => arg.startsWith('-'))) {
    process.stderr.write('Usage: node unbound-namespace-id.ts [project-root]\n');
    return 1;
  }
  const root = resolve(args[0] ?? process.cwd());
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    process.stderr.write(`${root}: not a directory\n`);
    return 1;
  }
  const shown = (path: string) => relative(root, path).split(sep).join('/');
  const files: ProjectFiles = {
    contracts: [],
    migrations: [],
    refs: [],
    migrationTs: [],
    links: [],
    leftovers: [],
  };
  walk(root, files);
  const plan: Plan = {
    writes: new Map(),
    renames: [],
    removals: [],
    extensionCopies: [],
    stops: [],
    left: [],
    hashes: new Map(),
    known: new Set(),
  };
  for (const file of files.contracts) planContract(file, plan, shown);
  if (plan.stops.length === 0) {
    for (const file of files.migrations) planMigration(file, plan, shown);
    for (const file of files.refs) planRef(file, plan, shown);
  }
  if (plan.stops.length > 0) {
    process.stderr.write(
      `Changed no file, because:\n${[...new Set(plan.stops)].map((line) => `  ${line}\n`).join('')}`,
    );
    return 1;
  }
  for (const path of files.migrationTs) {
    const { text } = readText(path);
    const next = replaceTokens(renamedSourceText(text), plan.hashes);
    if (next !== text) plan.writes.set(path, next);
  }

  const written: string[] = [];
  try {
    for (const path of files.leftovers) rmSync(path, { recursive: true, force: true });
    for (const dir of plan.extensionCopies) removeDirectory(dir);
    for (const [path, text] of plan.writes) {
      const current = readText(path);
      if (current.text === text) continue;
      replaceFile(path, current.bom + text);
      written.push(path);
    }
    for (const dir of plan.removals) removeDirectory(dir);
    for (const [from, to] of plan.renames) renameSync(from, to);
  } catch (error) {
    process.stderr.write(
      `${String(error)}; the upgrade stopped partway. Run the script again to finish it\n`,
    );
    return 1;
  }

  const lines: string[] = [];
  if (
    written.length === 0 &&
    plan.renames.length === 0 &&
    plan.removals.length === 0 &&
    plan.extensionCopies.length === 0
  ) {
    lines.push(`No file holds the namespace id "${OLD_ID}"; nothing changed.`);
  } else {
    if (written.length > 0)
      lines.push(
        'Rewrote:',
        ...written.map((path) => `  ${shown(renamedPathOf(path, plan.renames))}`),
      );
    if (plan.renames.length > 0)
      lines.push(
        'Renamed:',
        ...plan.renames.map(([from, to]) => `  ${shown(from)}/ -> ${shown(to)}/`),
      );
    if (plan.removals.length > 0)
      lines.push(
        'Removed, the same as the snapshot under the new hash:',
        ...plan.removals.map((dir) => `  ${shown(dir)}/`),
      );
    if (plan.extensionCopies.length > 0)
      lines.push(
        'Removed, for `prisma contract emit` to write again from the upgraded extension:',
        ...plan.extensionCopies.map((dir) => `  ${shown(dir)}/`),
      );
    if (plan.hashes.size > 0)
      lines.push(
        'Hashes (old -> new):',
        ...[...plan.hashes].map(([from, to]) => `  ${from} -> ${to}`),
      );
  }
  if (files.links.length > 0)
    lines.push(
      'Did not follow these symbolic links; run the script on the folder each points to if it holds Prisma files:',
      ...files.links.map((path) => `  ${shown(path)}`),
    );
  process.stdout.write(`${lines.join('\n')}\n`);
  if (plan.left.length === 0) return 0;
  process.stderr.write(`Left unchanged:\n${plan.left.map((line) => `  ${line}\n`).join('')}`);
  return 1;
}

/** Where `path` is after its snapshot directory was renamed. */
function renamedPathOf(path: string, renames: readonly [string, string][]): string {
  for (const [from, to] of renames)
    if (path === from || path.startsWith(`${from}${sep}`)) return to + path.slice(from.length);
  return path;
}

process.exitCode = main(process.argv.slice(2));
