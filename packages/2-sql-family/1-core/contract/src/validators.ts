import { ContractValidationError } from '@internal/contract/contract-validation-error';
import { convertContractDocument } from '@internal/contract/format-version';
import { carriesFormatVersion } from '@internal/contract/stored-format';
import {
  type Contract,
  ContractExecutionSectionSchema,
  ContractFieldTypeSchema,
  type ContractModel,
  CrossReferenceSchema,
} from '@internal/contract/types';
import {
  removedDomainKeyProblems,
  validateContractDomain,
} from '@internal/contract/validate-domain';
import { validateStorageValueObjects } from '@internal/contract/validate-storage';
import {
  createDataTypeLookup,
  DATA_TYPE_ID_PATTERN,
  type DataTypeLookup,
} from '@internal/framework-components/codec';
import {
  type AnyEntityKindDescriptor,
  isPlainRecord,
  type Namespace,
} from '@internal/framework-components/ir';
import { canonicalizeJson } from '@internal/framework-components/utils';
import {
  computeCheckContentHash,
  computeIndexContentHash,
  indexColumnName,
} from '@internal/sql-schema-ir/naming';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { docsUrlFor } from '@internal/utils/structured-error';
import { type Type, type } from 'arktype';
import { contractError } from './contract-errors';
import { composeSqlEntityKinds } from './entity-kinds';
import { assertFormatVersionHolds } from './format-version';
import { sameColumns, startsWithColumns } from './index-equivalence';
import { nonEmptyTypeParams } from './ir/storage-type-instance';
import {
  isSqlViewModelStorage,
  type ModelSource,
  modelSourceName,
  modelSourceOf,
} from './model-source';
import {
  isOptionalOverRequiredColumns,
  relationHasForeignKey,
  resolveSqlToOneRelationStorage,
} from './relation-storage';
import { sameSqlColumnType } from './sql-data-type';

export { missingBaseKeyLink } from './base-key-link';
export {
  describeSqlFieldType,
  type SqlFieldType,
  sameSqlFieldElementType,
  sameSqlFieldType,
} from './field-type';
export {
  CheckConstraintSchema,
  ColumnDefaultFunctionSchema,
  ColumnDefaultLiteralSchema,
  ColumnDefaultSchema,
  ForeignKeyReferenceSchema,
  ForeignKeySchema,
  ForeignKeySourceSchema,
  IndexSchema,
  ReferentialActionSchema,
  StorageTableSchema,
  StorageValueSetSchema,
  StorageViewSchema,
} from './ir/storage-entry-schemas';
export { validateSqlFieldsAndVariantStorage } from './variant-validation';

import type {
  CheckConstraint,
  ForeignKey,
  Index,
  SqlStorage,
  SqlTableOrViewModelStorage,
  StorageColumn,
  StorageTable,
  StorageTypeInstanceInput,
  StorageView,
} from './types';

const ControlPolicySchema = type("'managed' | 'tolerated' | 'external' | 'observed'");
const DomainEnumRefSchema = type({
  '+': 'reject',
  plane: "'domain'",
  namespaceId: 'string',
  entityKind: "'enum'",
  entityName: 'string',
  'spaceId?': 'string',
});

/**
 * Codec-triple entry persisted under `storage.types[name]`. Carries an
 * enumerable literal `kind: 'codec-instance'` discriminator so the
 * polymorphic slot dispatch can distinguish codec triples from
 * class-instance kinds (e.g. `'postgres-enum'`) sharing the slot.
 */
const StorageTypeInstanceSchema = type
  .declare<StorageTypeInstanceInput & { kind: 'codec-instance' }>()
  .type({
    kind: "'codec-instance'",
    codecId: 'string',
    dataType: DATA_TYPE_ID_PATTERN,
    'typeParams?': 'Record<string, unknown>',
  })
  .onUndeclaredKey('reject');

/** Document-scoped `storage.types`: codec triples only. */
const DocumentScopedStorageTypeSchema = StorageTypeInstanceSchema;

/**
 * Domain enum entry under `domain.namespaces[id].enum[name]`.
 * Carries the codec id and an ordered `members` array of `{name, value}` pairs.
 */
export const ContractEnumSchema = type({
  '+': 'reject',
  codecId: 'string',
  members: type({
    '+': 'reject',
    name: 'string',
    value: 'string | number | boolean | null | unknown[] | Record<string, unknown>',
  })
    .array()
    .readonly(),
});

/**
 * Derives a schema map from a descriptor map: maps each kind's key to its
 * `schema` field. Used by validation functions to validate entries.
 */
function schemaViewOf(
  kinds: ReadonlyMap<string, AnyEntityKindDescriptor>,
): ReadonlyMap<string, Type<unknown>> {
  return new Map([...kinds].map(([k, d]) => [k, d.schema]));
}

const DEFAULT_SQL_KINDS = composeSqlEntityKinds();

/**
 * Builds the per-namespace entry schema for `storage.namespaces[id]`.
 *
 * Validation is descriptor-driven: the `kinds` map carries both the schema
 * (used here for structural validation) and the construct function (used at
 * hydration time). An unregistered key fails validation naming the kind and
 * the namespace id, so validation fails closed.
 */
export function createNamespaceEntrySchema(
  kinds: ReadonlyMap<string, AnyEntityKindDescriptor>,
): Type<unknown> {
  const schemas = schemaViewOf(kinds);
  const knownKinds = new Set(kinds.keys());
  return type({
    '+': 'reject',
    id: 'string',
    'kind?': 'string',
    entries: 'object',
  }).narrow((ns, ctx) => {
    if (!isPlainRecord(ns.entries)) {
      return ctx.mustBe('an entries object');
    }
    for (const [key, innerMap] of Object.entries(ns.entries)) {
      if (!knownKinds.has(key)) {
        return ctx.reject({
          expected: `entries key "${key}" in namespace "${ns.id}" is not a registered entity kind`,
        });
      }
      if (!isPlainRecord(innerMap)) {
        return ctx.reject({
          expected: `entries["${key}"] in namespace "${ns.id}" must be an object`,
        });
      }
      const entrySchema = blindCast<
        Type<unknown>,
        'knownKinds.has(key) guarantees schemas.get(key) is defined'
      >(schemas.get(key));
      for (const [name, value] of Object.entries(innerMap)) {
        const parsed = entrySchema(value);
        if (parsed instanceof type.errors) {
          for (const problem of parsed) {
            ctx.reject({
              relativePath: ['entries', key, name, ...problem.path],
              problem: problem.problem,
            });
          }
          return false;
        }
      }
    }
    return true;
  });
}

/**
 * Builds the storage schema. Pack contributions reach the per-namespace
 * entry shape through {@link createNamespaceEntrySchema}; the
 * document-scoped `storage.types` field (codec triples only) and the
 * storage hash stay family-shared.
 */
export function createSqlStorageSchema(
  kinds: ReadonlyMap<string, AnyEntityKindDescriptor>,
): Type<unknown> {
  const namespaceEntry = createNamespaceEntrySchema(kinds);
  return type({
    '+': 'reject',
    storageHash: 'string',
    'types?': type({ '[string]': DocumentScopedStorageTypeSchema }),
    // `unbound` is NOT required here: cross-namespace contracts can
    // declare only named namespaces (see cross-namespace FK fixtures). The
    // unbound slot is injected when absent by `ensureUnboundNamespaceSlot`
    // in `build-contract.ts`, not enforced here structurally.
    'namespaces?': type({ '[string]': namespaceEntry }),
  });
}

const StorageSchema = createSqlStorageSchema(DEFAULT_SQL_KINDS);

/** The refusal of a value-object column when the stack declares no value-object storage type. */
export function valueObjectStorageTypeMissingMessage(columnPath: string): string {
  return `${columnPath}: a value-object column needs the stack's value-object storage type, and the stack declares none`;
}

const LISTED_REMOVED_KEYS = 5;

function fieldOf(value: unknown, key: string): unknown {
  return isPlainRecord(value) ? value[key] : undefined;
}

function entriesOf(value: unknown): readonly (readonly [string, unknown])[] {
  return isPlainRecord(value) ? Object.entries(value) : [];
}

function storedColumnEntries(
  storage: unknown,
): readonly { readonly path: string; readonly entry: unknown }[] {
  return entriesOf(fieldOf(storage, 'namespaces')).flatMap(([namespaceId, namespace]) =>
    entriesOf(fieldOf(fieldOf(namespace, 'entries'), 'table')).flatMap(([tableName, table]) =>
      entriesOf(fieldOf(table, 'columns')).map(([columnName, column]) => ({
        path: `storage.namespaces.${namespaceId}.entries.table.${tableName}.columns.${columnName}`,
        entry: column,
      })),
    ),
  );
}

function pathsHolding(
  entries: readonly { readonly path: string; readonly entry: unknown }[],
  key: string,
): readonly string[] {
  return entries
    .filter(({ entry }) => isPlainRecord(entry) && Object.hasOwn(entry, key))
    .map(({ path }) => path);
}

function listedProblems(
  paths: readonly string[],
  describe: (path: string) => string,
): readonly string[] {
  const listed = paths.slice(0, LISTED_REMOVED_KEYS).map(describe);
  const unlisted = paths.length - listed.length;
  return unlisted > 0
    ? [
        ...listed,
        `and ${unlisted} more ${unlisted === 1 ? 'path' : 'paths'} (${paths.length} in all)`,
      ]
    : listed;
}

/**
 * Contracts emitted before a column named its data type stored the database type name in `nativeType` on columns and `storage.types` entries. The first five such keys are reported with their paths and the rest are counted, so an old contract is refused with a short message that says what changed.
 */
function storedTypeNameProblems(storage: unknown): readonly string[] {
  const types = entriesOf(fieldOf(storage, 'types')).map(([typeName, entry]) => ({
    path: `storage.types.${typeName}`,
    entry,
  }));
  return listedProblems(
    pathsHolding([...storedColumnEntries(storage), ...types], 'nativeType'),
    (path) =>
      `${path}.nativeType: contracts no longer store a column's database type name; the column names its data type in "dataType"`,
  );
}

/** One sentence that says what to do about a removed column key, followed by the first five columns that hold it and a count of the rest. */
function removedColumnKeyProblems(
  storage: unknown,
  key: string,
  whatToDo: string,
): readonly string[] {
  const paths = pathsHolding(storedColumnEntries(storage), key);
  if (paths.length === 0) return [];
  const listed = paths.slice(0, LISTED_REMOVED_KEYS).map((path) => `${path}.${key}`);
  const unlisted = paths.length - listed.length;
  const more = unlisted > 0 ? `, and ${unlisted} more (${paths.length} in all)` : '';
  return [`${whatToDo} Columns: ${listed.join(', ')}${more}`];
}

/** Contracts emitted before generated checks became mandatory stored the checks a column waived in `noCheck`. */
function checkWaiverProblems(storage: unknown): readonly string[] {
  return removedColumnKeyProblems(
    storage,
    'noCheck',
    'contracts no longer store check waivers in "noCheck", so re-emit the contract from its source, or rewrite a stored contract such as a migration snapshot with remove-nocheck.ts, which ships in the remove-nocheck scripts of the Prisma 8 upgrade guide.',
  );
}

/** Contracts emitted before type aliases were expanded into each column stored the alias a column was typed by in `typeRef`. */
function typeAliasProblems(storage: unknown): readonly string[] {
  return removedColumnKeyProblems(
    storage,
    'typeRef',
    'contracts no longer store type aliases, so re-emit the contract from its source, or rewrite a stored contract such as a migration snapshot with expand-type-aliases.ts, which ships in the expand-type-aliases scripts of the Prisma 8 upgrade guide.',
  );
}

/** The removed keys of the oldest format the contract is in: a contract that still stores `nativeType` is refused for that first, then one that stores `noCheck`, since each is rewritten at an earlier step of the upgrade than the next. */
function removedKeyProblems(storage: unknown): readonly string[] {
  for (const problems of [storedTypeNameProblems, checkWaiverProblems, typeAliasProblems]) {
    const found = problems(storage);
    if (found.length > 0) return found;
  }
  return [];
}

/**
 * A SQL value object member that is a union or a dictionary, named by its value object and member. The storage schema refuses it too, but at the path of its namespace, so this names it first.
 */
function unenforceableValueObjectMemberProblems(storage: unknown): readonly string[] {
  return entriesOf(fieldOf(storage, 'namespaces')).flatMap(([namespaceId, namespace]) =>
    entriesOf(fieldOf(fieldOf(namespace, 'entries'), 'valueObject')).flatMap(
      ([valueObjectName, valueObject]) =>
        entriesOf(fieldOf(valueObject, 'fields')).flatMap(([memberName, member]) => {
          const kind =
            fieldOf(fieldOf(member, 'type'), 'kind') === 'union'
              ? 'union'
              : fieldOf(member, 'dict') === true
                ? 'dictionary'
                : undefined;
          return kind === undefined
            ? []
            : [
                `value object "${namespaceId}:${valueObjectName}" member "${memberName}" is a ${kind}; SQL value objects hold no unions or dictionaries, since their check cannot enforce them`,
              ];
        }),
    ),
  );
}

/** The problems a stored contract has before its structure is validated: removed keys first, then value object members SQL cannot enforce. */
function preStructuralStorageProblems(storage: unknown): readonly string[] {
  const removedKeys = removedKeyProblems(storage);
  return removedKeys.length > 0 ? removedKeys : unenforceableValueObjectMemberProblems(storage);
}

type NamespacedStorageWalk = {
  readonly namespaces: Readonly<
    Record<
      string,
      Namespace & { readonly entries: Readonly<Record<string, Readonly<Record<string, unknown>>>> }
    >
  >;
};

/**
 * Any entries entity that declares both a `tableName` and a physical `name`
 * (e.g. a target's RLS policy entities) shares one physical-name space per
 * table: two such entries of one kind on the same table would collide as
 * DDL (`CREATE POLICY "<name>" ON <table>` fails on the second), while the
 * same name on different tables is legal. Structural — no entry-kind
 * vocabulary; `table` entries are keyed by name already and are excluded.
 */
function validateTableScopedEntryNames(storage: SqlStorage, errors: string[]): void {
  for (const [namespaceId, ns] of Object.entries(storage.namespaces)) {
    if (!isPlainRecord(ns.entries)) continue;
    for (const [entriesKind, slot] of Object.entries(ns.entries)) {
      if (entriesKind === 'table' || !isPlainRecord(slot)) continue;
      const seen = new Map<string, number>();
      for (const entity of Object.values(slot)) {
        // Entities are IR class instances here (and plain records on the
        // deserialize path) — read structurally, not via a plain-record guard.
        if (typeof entity !== 'object' || entity === null) continue;
        const record = blindCast<
          Record<string, unknown>,
          'structural read of an entries entity (class instance or plain record); only string-typed name/tableName are consumed'
        >(entity);
        const name = record['name'];
        const tableName = record['tableName'];
        if (typeof name !== 'string' || typeof tableName !== 'string') continue;
        const key = JSON.stringify([tableName, name]);
        seen.set(key, (seen.get(key) ?? 0) + 1);
        if (seen.get(key) === 2) {
          errors.push(
            `Namespace "${namespaceId}" table "${tableName}": ${entriesKind} "${name}" is declared multiple times`,
          );
        }
      }
    }
  }
}

function eachStorageTable(storage: NamespacedStorageWalk) {
  return Object.entries(storage.namespaces).flatMap(([namespaceId, ns]) =>
    Object.entries(ns.entries['table'] ?? {}).map(([tableName, table]) => ({
      namespaceId,
      tableName,
      table,
    })),
  );
}

function eachStorageView(storage: NamespacedStorageWalk) {
  return Object.entries(storage.namespaces).flatMap(([namespaceId, ns]) =>
    Object.entries(ns.entries['view'] ?? {}).map(([viewName, view]) => ({
      namespaceId,
      viewName,
      view: blindCast<StorageView, 'view entry in structurally validated SQL storage'>(view),
      tables: ns.entries['table'] ?? {},
    })),
  );
}

/** What a view may not have in common with, or be named by, the rest of its namespace: a table of its name, and an entity of a table such as a row policy. */
function validateViewNames(storage: SqlStorage, errors: string[]): void {
  for (const { namespaceId, viewName, tables } of eachStorageView(storage)) {
    if (Object.hasOwn(tables, viewName)) {
      errors.push(
        `Namespace "${namespaceId}" has a table and a view named "${viewName}"; a table and a view of one namespace cannot have the same name`,
      );
    }
    const entries = storage.namespaces[namespaceId]?.entries ?? {};
    for (const [entityKind, slot] of Object.entries(entries)) {
      if (entityKind === 'table' || entityKind === 'view') continue;
      for (const [entityName, entity] of Object.entries(slot ?? {})) {
        if (typeof entity !== 'object' || entity === null) continue;
        if (Reflect.get(entity, 'tableName') !== viewName) continue;
        errors.push(
          `Namespace "${namespaceId}" ${entityKind} "${entityName}" is declared on "${viewName}", which is a view; only a table can have it`,
        );
      }
    }
  }
}

/** The order of a key's columns means nothing on a view, so two keys on the same columns are one statement written twice, which is refused as for a table's unique constraints. */
function validateViewUniqueKeys(storage: SqlStorage, errors: string[]): void {
  for (const { namespaceId, viewName, view } of eachStorageView(storage)) {
    const seen = new Set<string>();
    for (const { columns } of view.uniqueKeys ?? []) {
      const coordinate = `Namespace "${namespaceId}" view "${viewName}"`;
      const duplicateColumn = findDuplicateValue(columns);
      if (duplicateColumn !== undefined) {
        errors.push(`${coordinate}: unique key contains duplicate column "${duplicateColumn}"`);
      }
      const signature = JSON.stringify([...columns].sort());
      if (seen.has(signature)) {
        errors.push(`${coordinate}: duplicate unique key on columns [${columns.join(', ')}]`);
      }
      seen.add(signature);
    }
  }
}

function findDuplicateValue(values: readonly string[]): string | undefined {
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) {
      return value;
    }
    seen.add(value);
  }
  return undefined;
}

/** A column may appear at most once in one index's element tuple. */
function rejectRepeatedIndexColumns(
  indexes: readonly Index[],
  coordinate: string,
  errors: string[],
): void {
  for (const index of indexes) {
    const duplicateColumn = findDuplicateValue((index.columns ?? []).map(indexColumnName));
    if (duplicateColumn !== undefined) {
      errors.push(`${coordinate}: index contains duplicate column "${duplicateColumn}"`);
    }
  }
}

/**
 * Two wire-named indexes with the same content are one index written twice —
 * the content hash is their identity, so neither spelling can survive. An
 * exact-named index is identified by its name instead, so content twins under
 * two names are legal and a repeated name is rejected by the named-object
 * check.
 */
function rejectDuplicateWireNamedIndexContent(
  indexes: readonly Index[],
  coordinate: string,
  errors: string[],
): void {
  const seenContent = new Set<string>();
  for (const index of indexes) {
    if (index.prefix === undefined) continue;
    const content = computeIndexContentHash(index);
    if (seenContent.has(content)) {
      errors.push(
        `${coordinate}: duplicate index definition on columns [${(index.columns ?? []).map(indexColumnName).join(', ')}]`,
      );
      continue;
    }
    seenContent.add(content);
  }
}

/**
 * Two wire-named checks with the same predicate are one check written twice —
 * the content hash is their identity, so neither spelling can survive, and
 * whitespace variants of one predicate collapse onto the same hash. An
 * exact-named check is identified by its name instead, so content twins under
 * two names are legal (the legacy shape a database adopts from) and a repeated
 * name is rejected by the named-object check.
 */
function rejectDuplicateWireNamedCheckContent(
  checks: readonly CheckConstraint[],
  coordinate: string,
  errors: string[],
): void {
  const seenContent = new Set<string>();
  for (const check of checks) {
    if (check.prefix === undefined) continue;
    const content = computeCheckContentHash(check.expression);
    if (seenContent.has(content)) {
      errors.push(
        `${coordinate}: duplicate check constraint definition (expression "${check.expression}")`,
      );
      continue;
    }
    seenContent.add(content);
  }
}

const ModelFieldSchema = type({
  '+': 'reject',
  nullable: 'boolean',
  type: ContractFieldTypeSchema,
  many: type('false').or({ '+': 'reject', elementNullable: 'boolean' }).default(false),
  'dict?': 'true',
  'valueSet?': DomainEnumRefSchema,
});

const ModelStorageFieldSchema = type({
  '+': 'reject',
  column: 'string',
  'codecId?': 'string',
  'nullable?': 'boolean',
});

const TableModelStorageSchema = type({
  '+': 'reject',
  table: 'string',
  namespaceId: 'string',
  fields: type({ '[string]': ModelStorageFieldSchema }),
});

const ViewModelStorageSchema = type({
  '+': 'reject',
  view: 'string',
  namespaceId: 'string',
  fields: type({ '[string]': ModelStorageFieldSchema }),
});

const ModelStorageSchema = TableModelStorageSchema.or(ViewModelStorageSchema);

const ContractRelationThroughSchema = type({
  '+': 'reject',
  table: 'string',
  namespaceId: 'string',
  parentColumns: type.string.array().atLeastLength(1).readonly(),
  childColumns: type.string.array().atLeastLength(1).readonly(),
  targetColumns: type.string.array().atLeastLength(1).readonly(),
});

const ContractRelationOnSchema = type({
  '+': 'reject',
  localFields: type.string.array().atLeastLength(1).readonly(),
  targetFields: type.string.array().atLeastLength(1).readonly(),
});

const ContractManyToManyRelationSchema = type({
  '+': 'reject',
  to: CrossReferenceSchema,
  cardinality: "'N:M'",
  on: ContractRelationOnSchema,
  through: ContractRelationThroughSchema,
});

const ContractToOneRelationSchema = type({
  '+': 'reject',
  to: CrossReferenceSchema,
  cardinality: "'1:1' | 'N:1'",
  'nullable?': 'boolean',
  on: ContractRelationOnSchema,
});

const ContractToManyRelationSchema = type({
  '+': 'reject',
  to: CrossReferenceSchema,
  cardinality: "'1:N'",
  on: ContractRelationOnSchema,
});

const ContractReferenceRelationSchema = ContractManyToManyRelationSchema.or(
  ContractToOneRelationSchema,
).or(ContractToManyRelationSchema);

const ContractEmbedRelationSchema = type({
  '+': 'reject',
  to: CrossReferenceSchema,
  cardinality: "'1:1' | '1:N'",
});

const ContractRelationSchema = ContractReferenceRelationSchema.or(ContractEmbedRelationSchema);

const ModelSchema = type({
  '+': 'reject',
  storage: ModelStorageSchema,
  'fields?': type({ '[string]': ModelFieldSchema }),
  'relations?': type({ '[string]': ContractRelationSchema }),
  'discriminator?': type({ '+': 'reject', field: 'string' }),
  'variants?': type({ '[string]': CrossReferenceSchema }),
  'base?': CrossReferenceSchema,
  'owner?': 'string',
});

const ContractMetaSchema = type({
  '[string]': 'unknown',
});

/**
 * Builds the full SQL contract schema. The storage subtree threads
 * pack contributions through {@link createSqlStorageSchema}; the rest
 * of the contract envelope is family-shared.
 */
export function createSqlContractSchema(
  kinds: ReadonlyMap<string, AnyEntityKindDescriptor>,
): Type<unknown> {
  const storage = createSqlStorageSchema(kinds);
  return type({
    '+': 'reject',
    target: 'string',
    targetFamily: "'sql'",
    'coreHash?': 'string',
    profileHash: 'string',
    'requiredCapabilities?': 'string[]',
    'extensions?': 'Record<string, unknown>',
    'meta?': ContractMetaSchema,
    'defaultControlPolicy?': ControlPolicySchema,
    'roots?': type({ '[string]': CrossReferenceSchema }),
    domain: type({
      '+': 'reject',
      namespaces: type({
        '[string]': type({
          '+': 'reject',
          models: type({ '[string]': ModelSchema }),
          'enum?': type({ '[string]': ContractEnumSchema }),
        }),
      }),
    }),
    storage,
    'execution?': ContractExecutionSectionSchema,
  });
}

const SqlContractSchema = createSqlContractSchema(DEFAULT_SQL_KINDS);

/**
 * Validates the structural shape of SqlStorage using Arktype. Pure
 * structural check: namespace IR is never materialized here (that needs
 * a target concretion via the serializer hydration path), so this throws
 * on invalid input and constructs nothing.
 *
 * @param value - The storage value to validate
 * @throws Error if the storage structure is invalid
 */
export function validateStorage(value: unknown): void {
  const preStructuralProblems = preStructuralStorageProblems(value);
  const result = StorageSchema(value);
  const errors =
    preStructuralProblems.length > 0
      ? [...preStructuralProblems]
      : result instanceof type.errors
        ? result.map((p: { message: string }) => p.message)
        : [];
  if (errors.length > 0) {
    throw contractError(
      'CONTRACT.VALIDATION_FAILED',
      `Storage validation failed: ${errors.join('; ')}`,
      {
        meta: { errors },
      },
    );
  }
}

export function validateModel(value: unknown): unknown {
  const result = ModelSchema(value);
  if (result instanceof type.errors) {
    const errors = result.map((p: { message: string }) => p.message);
    throw contractError(
      'CONTRACT.VALIDATION_FAILED',
      `Model validation failed: ${errors.join('; ')}`,
      {
        meta: { errors },
      },
    );
  }
  return result;
}

const WRITTEN_BY_EARLIER_RELEASE = `This contract was written by an earlier release of Prisma, in a format this release no longer reads. Prisma includes a tool that brings your stored contracts up to date. How to run it: ${docsUrlFor('CONTRACT.VALIDATION_FAILED')}`;

/** Whether `value` stores its required capabilities as an earlier release or a development build wrote them: under `capabilities`, or grouped by provider. */
function storesCapabilitiesInAnEarlierForm(value: object): boolean {
  return (
    Object.hasOwn(value, 'capabilities') || isPlainRecord(fieldOf(value, 'requiredCapabilities'))
  );
}

/**
 * Structural arktype validation of an SQL contract envelope. Internal
 * helper for {@link validateSqlContractFully} — exposed only inside
 * this module, since the family seam-of-record is the
 * `SqlContractSerializerBase.deserializeContract` SPI.
 */
function validateSqlContractStructure<T extends Contract<SqlStorage>>(
  value: unknown,
  contractSchema: Type<unknown>,
): T {
  if (typeof value !== 'object' || value === null) {
    throw new ContractValidationError(
      'Contract structural validation failed: value must be an object',
      'structural',
    );
  }

  const targetFamily = 'targetFamily' in value ? value.targetFamily : undefined;
  if (targetFamily !== undefined && targetFamily !== 'sql') {
    throw new ContractValidationError(`Unsupported target family: ${targetFamily}`, 'structural');
  }

  const preStructuralProblems = [
    ...removedDomainKeyProblems(value),
    ...preStructuralStorageProblems(fieldOf(value, 'storage')),
  ];
  if (preStructuralProblems.length > 0) {
    throw new ContractValidationError(
      `Contract structural validation failed: ${preStructuralProblems.join('; ')}`,
      'structural',
    );
  }

  if (storesCapabilitiesInAnEarlierForm(value)) {
    throw new ContractValidationError(WRITTEN_BY_EARLIER_RELEASE, 'structural');
  }

  const contractResult = contractSchema(value);

  if (contractResult instanceof type.errors) {
    const messages = contractResult.map((p: { message: string }) => p.message).join('; ');
    throw new ContractValidationError(
      `Contract structural validation failed: ${messages}`,
      'structural',
    );
  }

  // Arktype's inferred output type differs from T due to exactOptionalPropertyTypes
  // and branded hash types — the runtime value is structurally compatible after validation
  return blindCast<
    T,
    'contractSchema validated the SQL contract structure; generic literal types and branded hashes are not inferred by arktype'
  >(contractResult);
}

function foreignKeyBackingError(table: StorageTable, fk: ForeignKey): string | undefined {
  const { index } = fk;
  if (index === undefined) return undefined;
  const columns = fk.source.columns;
  if ('name' in index) {
    const named = table.indexes.find((candidate) => candidate.name === index.name);
    if (named === undefined) {
      return `is indexed by "${index.name}", but the table has no index with that name`;
    }
    return named.columns !== undefined &&
      startsWithColumns(named.columns.map(indexColumnName), columns)
      ? undefined
      : `is indexed by "${index.name}", but that index does not start with those columns`;
  }
  if ('primaryKey' in index) {
    return table.primaryKey !== undefined && startsWithColumns(table.primaryKey.columns, columns)
      ? undefined
      : "is indexed by the primary key, but the table's primary key does not start with those columns";
  }
  const described = `the unique constraint on [${index.unique.join(', ')}]`;
  if (!table.uniques.some((unique) => sameColumns(unique.columns, index.unique))) {
    return `is indexed by ${described}, but the table has no unique constraint on those columns`;
  }
  return startsWithColumns(index.unique, columns)
    ? undefined
    : `is indexed by ${described}, which does not start with those columns`;
}

/**
 * Validates semantic constraints on SqlStorage that cannot be expressed in Arktype schemas.
 *
 * Returns an array of human-readable error strings. Empty array = valid.
 *
 * Currently checks:
 * - duplicate named primary key / unique / index / foreign key objects within a table
 * - duplicate unique, index, or foreign key declarations within a table
 * - duplicate columns within primary key / unique / index definitions
 * - nullable columns in primary key definitions
 * - `setNull` referential action on a non-nullable FK column (would fail at runtime)
 * - `setDefault` referential action on a non-nullable FK column without a DEFAULT (would fail at runtime)
 * - a foreign key whose `index` is an index, primary key or unique constraint its table does not have
 * - a view with the name of a table of its namespace, or that a table's entity such as a row policy names
 * - duplicate unique keys of a view, and duplicate columns within one
 */
export function validateStorageSemantics(storage: SqlStorage): string[] {
  const errors: string[] = [];

  validateTableScopedEntryNames(storage, errors);
  validateViewNames(storage, errors);
  validateViewUniqueKeys(storage, errors);

  for (const { namespaceId, tableName, table: rawTable } of eachStorageTable(storage)) {
    const table = blindCast<StorageTable, 'table entry in structurally validated SQL storage'>(
      rawTable,
    );
    const namedObjects = new Map<string, string[]>();
    const registerNamedObject = (kind: string, name: string | undefined) => {
      if (!name) return;
      namedObjects.set(name, [...(namedObjects.get(name) ?? []), kind]);
    };

    registerNamedObject('primary key', table.primaryKey?.name);
    for (const unique of table.uniques) {
      registerNamedObject('unique constraint', unique.name);
    }
    for (const index of table.indexes) {
      registerNamedObject('index', index.name);
    }
    for (const fk of table.foreignKeys) {
      registerNamedObject('foreign key', fk.name);
    }
    for (const check of table.checks ?? []) {
      registerNamedObject('check constraint', check.name);
    }

    for (const [name, kinds] of namedObjects) {
      if (kinds.length > 1) {
        errors.push(
          `Namespace "${namespaceId}" table "${tableName}": named object "${name}" is declared multiple times (${kinds.join(', ')})`,
        );
      }
    }

    if (table.primaryKey) {
      const duplicateColumn = findDuplicateValue(table.primaryKey.columns);
      if (duplicateColumn !== undefined) {
        errors.push(
          `Namespace "${namespaceId}" table "${tableName}": primary key contains duplicate column "${duplicateColumn}"`,
        );
      }

      for (const columnName of table.primaryKey.columns) {
        const column = table.columns[columnName];
        if (column?.nullable === true) {
          errors.push(
            `Namespace "${namespaceId}" table "${tableName}": primary key column "${columnName}" is nullable; primary key columns must be NOT NULL`,
          );
        }
      }
    }

    const seenUniqueDefinitions = new Set<string>();
    for (const unique of table.uniques) {
      const duplicateColumn = findDuplicateValue(unique.columns);
      if (duplicateColumn !== undefined) {
        errors.push(
          `Namespace "${namespaceId}" table "${tableName}": unique constraint contains duplicate column "${duplicateColumn}"`,
        );
      }

      const signature = JSON.stringify({ columns: unique.columns });
      if (seenUniqueDefinitions.has(signature)) {
        errors.push(
          `Namespace "${namespaceId}" table "${tableName}": duplicate unique constraint definition on columns [${unique.columns.join(', ')}]`,
        );
        continue;
      }
      seenUniqueDefinitions.add(signature);
    }

    const tableCoordinate = `Namespace "${namespaceId}" table "${tableName}"`;
    rejectRepeatedIndexColumns(table.indexes, tableCoordinate, errors);
    rejectDuplicateWireNamedIndexContent(table.indexes, tableCoordinate, errors);

    for (const fk of table.foreignKeys) {
      const error = foreignKeyBackingError(table, fk);
      if (error !== undefined) {
        errors.push(
          `${tableCoordinate}: foreign key on columns [${fk.source.columns.join(', ')}] ${error}`,
        );
      }
    }

    const seenForeignKeyDefinitions = new Set<string>();
    for (const fk of table.foreignKeys) {
      const signature = JSON.stringify({
        source: fk.source,
        target: fk.target,
        onDelete: fk.onDelete ?? null,
        onUpdate: fk.onUpdate ?? null,
      });
      if (seenForeignKeyDefinitions.has(signature)) {
        errors.push(
          `Namespace "${namespaceId}" table "${tableName}": duplicate foreign key definition on columns [${fk.source.columns.join(', ')}]`,
        );
        continue;
      }
      seenForeignKeyDefinitions.add(signature);
    }

    for (const fk of table.foreignKeys) {
      for (const colName of fk.source.columns) {
        const column = table.columns[colName];
        if (!column) continue;

        if (fk.onDelete === 'setNull' && !column.nullable) {
          errors.push(
            `Namespace "${namespaceId}" table "${tableName}": onDelete setNull on foreign key column "${colName}" which is NOT NULL`,
          );
        }
        if (fk.onUpdate === 'setNull' && !column.nullable) {
          errors.push(
            `Namespace "${namespaceId}" table "${tableName}": onUpdate setNull on foreign key column "${colName}" which is NOT NULL`,
          );
        }
        if (fk.onDelete === 'setDefault' && !column.nullable && column.default === undefined) {
          errors.push(
            `Namespace "${namespaceId}" table "${tableName}": onDelete setDefault on foreign key column "${colName}" which is NOT NULL and has no DEFAULT`,
          );
        }
        if (fk.onUpdate === 'setDefault' && !column.nullable && column.default === undefined) {
          errors.push(
            `Namespace "${namespaceId}" table "${tableName}": onUpdate setDefault on foreign key column "${colName}" which is NOT NULL and has no DEFAULT`,
          );
        }
      }
    }

    rejectDuplicateWireNamedCheckContent(table.checks ?? [], tableCoordinate, errors);
  }

  return errors;
}

/**
 * SQL storage logical-consistency checks: every model's storage names a real table or view, every domain field has a model.storage.fields entry, and every model.storage.fields[*].column resolves to a real column. Throws `ContractValidationError` on the first mismatch.
 */
export function validateModelStorageReferences(contract: Contract<SqlStorage>): void {
  for (const [namespaceId, namespace] of Object.entries(contract.domain.namespaces)) {
    for (const [modelName, model] of Object.entries(namespace.models)) {
      const modelStorage = blindCast<
        SqlTableOrViewModelStorage,
        'model storage validated by ModelStorageSchema'
      >(model.storage);
      const qualifiedName = `${namespaceId}:${modelName}`;
      const storageNamespaceId = modelStorage.namespaceId;
      if (storageNamespaceId !== namespaceId) {
        throw new ContractValidationError(
          `Model "${qualifiedName}" storage.namespaceId "${storageNamespaceId}" does not match domain namespace "${namespaceId}"`,
          'storage',
        );
      }

      const { entityKind, name: sourceName } = modelSourceName(modelStorage);
      const source = modelSourceOf(contract.storage, modelStorage);
      if (source === undefined) {
        throw new ContractValidationError(
          `Model "${qualifiedName}" references non-existent ${entityKind} "${storageNamespaceId}.${sourceName}"`,
          'storage',
        );
      }
      if (isSqlViewModelStorage(modelStorage)) {
        assertViewModelIsNotPolymorphic(qualifiedName, model);
      }

      for (const fieldName of Object.keys(model.fields)) {
        if (!Object.hasOwn(modelStorage.fields, fieldName)) {
          throw new ContractValidationError(
            `Model "${qualifiedName}" field "${fieldName}" has no entry in storage.fields, so no column holds it`,
            'storage',
          );
        }
      }

      const columnNames = new Set(Object.keys(source.columns));
      for (const [fieldName, field] of Object.entries(modelStorage.fields)) {
        if (!columnNames.has(field.column)) {
          throw new ContractValidationError(
            `Model "${qualifiedName}" field "${fieldName}" references non-existent column "${field.column}" in ${entityKind} "${sourceName}"`,
            'storage',
          );
        }
      }
    }
  }
}

function assertViewModelIsNotPolymorphic(qualifiedName: string, model: ContractModel): void {
  const key = (['base', 'discriminator', 'variants'] as const).find(
    (candidate) => model[candidate] !== undefined,
  );
  if (key === undefined) return;
  throw new ContractValidationError(
    `Model "${qualifiedName}" is read from a view and has "${key}"; a model read from a view is neither a variant nor the base of one`,
    'domain',
  );
}

/** The names of a model's own fields and of the fields it inherits from its base models. */
function fieldNamesWithInherited(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
): ReadonlySet<string> {
  const names = new Set<string>();
  const seen = new Set<string>();
  let coordinate: { readonly namespace: string; readonly model: string } | undefined = {
    namespace: namespaceId,
    model: modelName,
  };
  while (coordinate !== undefined) {
    const key = JSON.stringify([coordinate.namespace, coordinate.model]);
    if (seen.has(key)) break;
    seen.add(key);
    const model: ContractModel | undefined =
      contract.domain.namespaces[coordinate.namespace]?.models[coordinate.model];
    if (model === undefined) break;
    for (const name of Object.keys(model.fields)) names.add(name);
    coordinate = model.base;
  }
  return names;
}

/**
 * Every relation joins on fields: its local fields are fields of the model that declares it, and its target fields are fields of the target model. The target side of a many-to-many relation names columns of its junction table instead. A cross-space relation's target is in another contract, so its target side is not checked. Throws `ContractValidationError` on the first name that is not a field.
 */
export function validateRelationJoinFields(contract: Contract<SqlStorage>): void {
  for (const [namespaceId, namespace] of Object.entries(contract.domain.namespaces)) {
    for (const [modelName, model] of Object.entries(namespace.models)) {
      for (const [relationName, relation] of Object.entries(model.relations)) {
        if (!('on' in relation)) continue;
        const location = `Relation "${relationName}" on model "${namespaceId}:${modelName}"`;
        const localFields = fieldNamesWithInherited(contract, namespaceId, modelName);
        for (const field of relation.on.localFields) {
          if (!localFields.has(field)) {
            throw new ContractValidationError(
              `${location} joins on "${field}", which is not a field of model "${namespaceId}:${modelName}"`,
              'domain',
            );
          }
        }
        if (relation.cardinality === 'N:M') {
          const { namespaceId: junctionNamespaceId, table: junctionTable } = relation.through;
          if (isView(contract, junctionNamespaceId, junctionTable)) {
            throw new ContractValidationError(
              `${location} goes through "${junctionNamespaceId}.${junctionTable}", which is a view; the junction of a many-to-many relation is a table`,
              'domain',
            );
          }
          for (const column of relation.on.targetFields) {
            if (!lookupStorageColumn(contract, junctionNamespaceId, junctionTable, column)) {
              throw new ContractValidationError(
                `${location} joins on "${column}", which is not a column of junction table "${junctionNamespaceId}.${junctionTable}"`,
                'domain',
              );
            }
          }
          continue;
        }
        if (relation.to.space !== undefined) continue;
        const targetFields = fieldNamesWithInherited(
          contract,
          relation.to.namespace,
          relation.to.model,
        );
        for (const field of relation.on.targetFields) {
          if (!targetFields.has(field)) {
            throw new ContractValidationError(
              `${location} joins on "${field}", which is not a field of model "${relation.to.namespace}:${relation.to.model}"`,
              'domain',
            );
          }
        }
      }
    }
  }
}

/**
 * Every execution default targets a column some model's field maps: an execution default is declared on a field, and it belongs to that field. Throws `ContractValidationError` on the first default on a column no field maps.
 */
export function validateExecutionDefaultsTargetMappedColumns(contract: Contract<SqlStorage>): void {
  const mappedColumns = new Set<string>();
  for (const namespace of Object.values(contract.domain.namespaces)) {
    for (const model of Object.values(namespace.models)) {
      const modelStorage = blindCast<
        SqlTableOrViewModelStorage,
        'model storage validated by ModelStorageSchema'
      >(model.storage);
      if (isSqlViewModelStorage(modelStorage)) continue;
      for (const field of Object.values(modelStorage.fields)) {
        mappedColumns.add(
          JSON.stringify([modelStorage.namespaceId, modelStorage.table, field.column]),
        );
      }
    }
  }

  for (const { ref } of contract.execution?.mutations.defaults ?? []) {
    if (isView(contract, ref.namespace, ref.entry)) {
      throw new ContractValidationError(
        `Execution default for column "${ref.field}" targets view "${ref.namespace}.${ref.entry}"; a view is not written, so its columns have no defaults`,
        'storage',
      );
    }
    if (!mappedColumns.has(JSON.stringify([ref.namespace, ref.entry, ref.field]))) {
      throw new ContractValidationError(
        `Execution default for column "${ref.field}" of table "${ref.namespace}.${ref.entry}" targets a column no field maps; execution defaults are declared on fields. Give the column a database default instead.`,
        'storage',
      );
    }
  }
}

/**
 * Cross-table consistency checks for SQL storage: primary key, unique,
 * index, and foreign key column references resolve to real columns;
 * NOT NULL columns don't carry a literal `null` default; FK column
 * counts match their referenced columns. Throws on the first mismatch.
 */
export function validateSqlStorageConsistency(contract: Contract<SqlStorage>): void {
  validateStorageValueObjects(contract.storage);
  for (const { namespaceId, tableName, table: rawTable } of eachStorageTable(contract.storage)) {
    const table = blindCast<StorageTable, 'table entry in structurally validated SQL storage'>(
      rawTable,
    );
    const columnNames = new Set(Object.keys(table.columns));

    if (table.primaryKey) {
      for (const colName of table.primaryKey.columns) {
        if (!columnNames.has(colName)) {
          throw new ContractValidationError(
            `Namespace "${namespaceId}" table "${tableName}" primaryKey references non-existent column "${colName}"`,
            'storage',
          );
        }
      }
    }

    for (const unique of table.uniques) {
      for (const colName of unique.columns) {
        if (!columnNames.has(colName)) {
          throw new ContractValidationError(
            `Namespace "${namespaceId}" table "${tableName}" unique constraint references non-existent column "${colName}"`,
            'storage',
          );
        }
      }
    }

    for (const index of table.indexes) {
      for (const colName of (index.columns ?? []).map(indexColumnName)) {
        if (!columnNames.has(colName)) {
          throw new ContractValidationError(
            `Namespace "${namespaceId}" table "${tableName}" index references non-existent column "${colName}"`,
            'storage',
          );
        }
      }
    }

    for (const [colName, column] of Object.entries(table.columns)) {
      if (!column.nullable && column.default?.kind === 'literal' && column.default.value === null) {
        throw new ContractValidationError(
          `Namespace "${namespaceId}" table "${tableName}" column "${colName}" is NOT NULL but has a literal null default`,
          'storage',
        );
      }
    }

    for (const fk of table.foreignKeys) {
      if (fk.source.namespaceId !== namespaceId || fk.source.tableName !== tableName) {
        throw new ContractValidationError(
          `Namespace "${namespaceId}" table "${tableName}" contains foreignKey with mismatched source coordinates (${fk.source.namespaceId}.${fk.source.tableName})`,
          'storage',
        );
      }

      for (const colName of fk.source.columns) {
        if (!columnNames.has(colName)) {
          throw new ContractValidationError(
            `Namespace "${namespaceId}" table "${tableName}" foreignKey references non-existent column "${colName}"`,
            'storage',
          );
        }
      }

      if (fk.target.spaceId === undefined) {
        const targetNamespace = ownEntry(contract.storage.namespaces, fk.target.namespaceId);
        const referencedRaw = ownEntry(targetNamespace?.entries.table, fk.target.tableName);
        if (referencedRaw === undefined) {
          if (isView(contract, fk.target.namespaceId, fk.target.tableName)) {
            throw new ContractValidationError(
              `Namespace "${namespaceId}" table "${tableName}" foreignKey references view "${fk.target.namespaceId}.${fk.target.tableName}"; a foreign key can only reference a table`,
              'storage',
            );
          }
          throw new ContractValidationError(
            `Namespace "${namespaceId}" table "${tableName}" foreignKey references non-existent table "${fk.target.namespaceId}.${fk.target.tableName}"`,
            'storage',
          );
        }
        const referencedTable = blindCast<
          StorageTable,
          'referenced table entry in structurally validated SQL storage'
        >(referencedRaw);
        const referencedColumnNames = new Set(Object.keys(referencedTable.columns));
        for (const colName of fk.target.columns) {
          if (!referencedColumnNames.has(colName)) {
            throw new ContractValidationError(
              `Namespace "${namespaceId}" table "${tableName}" foreignKey references non-existent column "${colName}" in table "${fk.target.tableName}"`,
              'storage',
            );
          }
        }
      }

      if (fk.source.columns.length !== fk.target.columns.length) {
        throw new ContractValidationError(
          `Namespace "${namespaceId}" table "${tableName}" foreignKey column count (${fk.source.columns.length}) does not match referenced column count (${fk.target.columns.length})`,
          'storage',
        );
      }
    }
  }
}

/** A unique key of a view names columns the view has. */
function validateViewConsistency(contract: Contract<SqlStorage>): void {
  for (const { namespaceId, viewName, view } of eachStorageView(contract.storage)) {
    for (const column of (view.uniqueKeys ?? []).flatMap(({ columns }) => columns)) {
      if (Object.hasOwn(view.columns, column)) continue;
      throw new ContractValidationError(
        `Namespace "${namespaceId}" view "${viewName}" unique key references non-existent column "${column}"`,
        'storage',
      );
    }
  }
}

export interface ValidateSqlContractFullyOptions {
  /**
   * Precomputed structural schema to validate against. Built once at
   * serializer construction time when the family `ContractSerializer`
   * has folded pack-contributed `validatorSchema` fragments into the
   * per-namespace entry shape; absent for the family-default validator
   * path (no pack contributions). Falls back to the cached default
   * `SqlContractSchema` when omitted.
   */
  readonly contractSchema?: Type<unknown>;
  /** The target's data types, which say what each column is stored as. Without them every column is stored as its own data type. */
  readonly dataTypes?: Pick<DataTypeLookup, 'get'>;
}

/**
 * Full SQL contract validation: structural (arktype) +
 * framework-shared domain + SQL storage logical-consistency + SQL
 * storage semantic + model ↔ storage reference checks. Throws
 * `ContractValidationError` on the first failure. Returns the
 * validated flat-data shape; IR class hydration happens in the SPI
 * base on top of this helper.
 *
 * A value that carries `formatVersion` or the old `schemaVersion` is a stored file: it is read through its format version before it is validated, and refused when it has content that version cannot hold. A value with neither is an in-memory contract.
 *
 * This is everything a stored migration snapshot must pass, not everything a contract the runtime runs must: that also passes {@link validateSqlFieldsAndVariantStorage}.
 */
export function validateSqlContractFully<T extends Contract<SqlStorage>>(
  value: unknown,
  options?: ValidateSqlContractFullyOptions,
): T {
  const stripped =
    typeof value === 'object' && value !== null
      ? (() => {
          const {
            formatVersion: _,
            _generated: _g,
            ...rest
          } = carriesFormatVersion(value)
            ? convertContractDocument(value)
            : blindCast<
                Record<string, unknown>,
                'non-null object read only to omit wire metadata before structural validation'
              >(value);
          return rest;
        })()
      : value;
  const schema = options?.contractSchema ?? SqlContractSchema;
  const validated = validateSqlContractStructure<T>(stripped, schema);
  if (carriesFormatVersion(value)) {
    assertFormatVersionHolds(
      blindCast<
        Parameters<typeof assertFormatVersionHolds>[0],
        'convertContractDocument accepted the file and its version, and the schema accepted its structure'
      >(value),
    );
  }
  validateContractDomain({
    roots: validated.roots,
    domain: validated.domain,
    storage: validated.storage,
  });
  validateSqlStorageConsistency(validated);
  validateViewConsistency(validated);
  const semanticErrors = validateStorageSemantics(validated.storage);
  if (semanticErrors.length > 0) {
    throw new ContractValidationError(
      `Contract semantic validation failed: ${semanticErrors.join('; ')}`,
      'storage',
    );
  }
  validateModelStorageReferences(validated);
  validateExecutionDefaultsTargetMappedColumns(validated);
  validateRelationJoinFields(validated);
  validateRelationThroughConsistency(validated, options?.dataTypes ?? createDataTypeLookup([]));
  validateToOneRelationNullabilityAgainstStorage(validated);
  return validated;
}

/**
 * A same-space to-one relation that states `nullable` must agree with its local columns: it is
 * nullable when one of them is (a column that cannot be resolved counts as nullable). When none is,
 * it is required, or nullable if the contract declares no foreign key for it, since then nothing
 * guarantees the related row. A relation without the flag is left to hydration, which derives it
 * from the columns.
 */
function validateToOneRelationNullabilityAgainstStorage(contract: Contract<SqlStorage>): void {
  for (const [namespaceId, namespace] of Object.entries(contract.domain.namespaces)) {
    for (const [modelName, model] of Object.entries(namespace.models)) {
      const storage = blindCast<SqlTableOrViewModelStorage, 'SQL contract model storage'>(
        model.storage,
      );
      for (const [relationName, relation] of Object.entries(model.relations)) {
        const isSameSpaceToOne =
          'on' in relation &&
          (relation.cardinality === '1:1' || relation.cardinality === 'N:1') &&
          relation.to.space === undefined;
        if (!isSameSpaceToOne || relation.nullable === undefined) continue;
        const location = `Relation "${relationName}" on model "${namespaceId}:${modelName}"`;
        const { ownsForeignKey, columns } = resolveSqlToOneRelationStorage(
          contract,
          storage,
          relation,
        );
        if (!ownsForeignKey) {
          if (relation.nullable) continue;
          throw new ContractValidationError(
            `${location} is required but does not own the foreign key, so nothing in storage guarantees the related row exists`,
            'storage',
          );
        }
        const anyNullable = columns.some((column) => column.nullable);
        if (relation.nullable === anyNullable) continue;
        if (
          isOptionalOverRequiredColumns(contract, storage, relation) &&
          !relationHasForeignKey(contract, storage, relation)
        ) {
          continue;
        }
        const columnList = columns
          .filter((column) => column.nullable !== relation.nullable)
          .map((column) => `"${column.name}"`)
          .join(', ');
        throw new ContractValidationError(
          relation.nullable
            ? `${location} is nullable but every local FK column is NOT NULL (columns ${columnList}), and its foreign key guarantees the related row`
            : `${location} is required but a local FK column is nullable (columns ${columnList})`,
          'storage',
        );
      }
    }
  }
}

function isView(contract: Contract<SqlStorage>, namespaceId: string, name: string): boolean {
  const views = ownEntry(contract.storage.namespaces, namespaceId)?.entries.view;
  return ownEntry(views, name) !== undefined;
}

function ownEntry<Entry>(
  entries: Readonly<Record<string, Entry>> | undefined,
  name: string,
): Entry | undefined {
  return entries !== undefined && Object.hasOwn(entries, name) ? entries[name] : undefined;
}

/** Storage column lookup for through-consistency validation. */
function lookupStorageColumn(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  tableName: string,
  columnName: string,
): StorageColumn | undefined {
  const rawTable = ownEntry(
    ownEntry(contract.storage.namespaces, namespaceId)?.entries.table,
    tableName,
  );
  if (rawTable === undefined) {
    return undefined;
  }
  const table = blindCast<StorageTable, 'structurally validated storage table'>(rawTable);
  return ownEntry(table.columns, columnName);
}

function describeColumnType(column: StorageColumn): string {
  return column.typeParams === undefined
    ? column.dataType
    : `${column.dataType} ${canonicalizeJson(column.typeParams)}`;
}

/** Whether a junction column has the type of the model column it joins. A view's column without type parameters states none, so the junction's are not compared with it. */
function joinsSameType(
  junctionColumn: StorageColumn,
  modelColumn: StorageColumn,
  modelSourceKind: ModelSource['entityKind'],
  dataTypes: Pick<DataTypeLookup, 'get'>,
): boolean {
  if (modelSourceKind === 'view' && nonEmptyTypeParams(modelColumn.typeParams) === undefined) {
    const { typeParams: _, ...withoutParams } = junctionColumn;
    return sameSqlColumnType(withoutParams, modelColumn, dataTypes);
  }
  return sameSqlColumnType(junctionColumn, modelColumn, dataTypes);
}

/**
 * Validates one side of an N:M join: the junction columns and the model
 * columns they pair against positionally must be equal in number, exist in
 * their tables, and have the same type by `sameSqlColumnType`.
 * The junction's storage foreign keys already guarantee this for user-declared
 * FK constraints, but `through` is a logical descriptor never tied to them by
 * the rest of validation — and the TS builder accepts explicit join columns
 * without requiring a junction FK at all — so this checks the columns directly
 * against storage, one path regardless of how the junction was authored.
 *
 * Joined columns must be the *same* storage type, not merely compatible:
 * relying on implicit conversion (e.g. `text`↔`character`) is unsafe on writes
 * — `character(n)` space-padding makes such coercions non-associative — and no
 * ADR sanctions heterogeneous junction columns. Equality is the conservative
 * default; it can be relaxed deliberately if a real use case ever appears.
 */
function validateThroughJoinSide(input: {
  readonly contract: Contract<SqlStorage>;
  readonly qualifiedName: string;
  readonly modelColumns: readonly string[];
  readonly modelColumnsLabel: string;
  /**
   * The model side of the join, when resolvable. Absent for a cross-space
   * target whose storage lives in another contract: the length and
   * junction-column-existence checks still run, but the target-column
   * existence and type checks are skipped because the target table is not
   * available here. `fieldToColumn` is present when `modelColumns` are domain
   * field names (the `on.*Fields` arrays), absent when they are already storage
   * column names (the `through.*Columns` arrays).
   */
  readonly model?: {
    readonly storage: SqlTableOrViewModelStorage;
    readonly fieldToColumn?: Readonly<Record<string, { readonly column: string }>>;
  };
  readonly junctionColumns: readonly string[];
  readonly junctionColumnsLabel: string;
  readonly junctionNamespaceId: string;
  readonly junctionTable: string;
  readonly dataTypes: Pick<DataTypeLookup, 'get'>;
}): void {
  const fail = (detail: string): ContractValidationError =>
    new ContractValidationError(
      `Many-to-many relation "${input.qualifiedName}" ${detail}`,
      'storage',
    );
  if (input.junctionColumns.length !== input.modelColumns.length) {
    throw fail(
      `pairs ${input.junctionColumnsLabel} (${input.junctionColumns.length}) with ${input.modelColumnsLabel} (${input.modelColumns.length}) of differing length; they join positionally and must match.`,
    );
  }
  for (const [index, junctionColumnName] of input.junctionColumns.entries()) {
    const modelColumnRef = input.modelColumns[index];
    if (modelColumnRef === undefined) {
      continue;
    }
    const junctionColumn = lookupStorageColumn(
      input.contract,
      input.junctionNamespaceId,
      input.junctionTable,
      junctionColumnName,
    );
    if (junctionColumn === undefined) {
      throw fail(
        `${input.junctionColumnsLabel} references column "${junctionColumnName}" absent from junction table "${input.junctionNamespaceId}.${input.junctionTable}".`,
      );
    }
    // Cross-space target: its storage lives in another contract, so the target
    // column's existence and type cannot be checked here. Length and
    // junction-column existence have already been validated above.
    const model = input.model;
    if (model === undefined) {
      continue;
    }
    const { entityKind, name } = modelSourceName(model.storage);
    const modelSource = `${entityKind} "${model.storage.namespaceId}.${name}"`;
    let modelColumnName = modelColumnRef;
    if (model.fieldToColumn !== undefined) {
      const mapped = model.fieldToColumn[modelColumnRef];
      if (mapped === undefined) {
        throw fail(
          `${input.modelColumnsLabel} references field "${modelColumnRef}" absent from model on ${modelSource}.`,
        );
      }
      modelColumnName = mapped.column;
    }
    const modelColumn = ownEntry(
      modelSourceOf(input.contract.storage, model.storage)?.columns,
      modelColumnName,
    );
    if (modelColumn === undefined) {
      throw fail(
        `${input.modelColumnsLabel} references column "${modelColumnName}" absent from ${modelSource}.`,
      );
    }
    if (!joinsSameType(junctionColumn, modelColumn, entityKind, input.dataTypes)) {
      throw fail(
        `joins "${input.junctionTable}.${junctionColumnName}" (${describeColumnType(junctionColumn)}) with "${name}.${modelColumnName}" (${describeColumnType(modelColumn)}) of differing storage type; junction columns must match the type of the column they reference.`,
      );
    }
  }
}

/**
 * Validates that every N:M relation's `through` descriptor is consistent with
 * the storage columns it joins: both join sides match in column count,
 * reference columns that exist in their tables, and pair columns of the same
 * storage type. Without this, a `through` that disagrees with storage surfaces
 * as a silently wrong JOIN at query time rather than a validation error here.
 */
function validateRelationThroughConsistency(
  contract: Contract<SqlStorage>,
  dataTypes: Pick<DataTypeLookup, 'get'>,
): void {
  for (const [namespaceId, namespace] of Object.entries(contract.domain.namespaces)) {
    for (const [modelName, model] of Object.entries(namespace.models)) {
      for (const [relationName, relation] of Object.entries(model.relations)) {
        if (relation.cardinality !== 'N:M') continue;
        const qualifiedName = `${namespaceId}.${modelName}.${relationName}`;
        const { on, through } = relation;
        const modelStorage = blindCast<SqlTableOrViewModelStorage, 'SQL contract model storage'>(
          model.storage,
        );
        // Parent side: the owning model's localFields (domain field names) join
        // the junction's parentColumns (storage columns).
        validateThroughJoinSide({
          dataTypes,
          contract,
          qualifiedName,
          modelColumns: on.localFields,
          modelColumnsLabel: 'on.localFields',
          model: { storage: modelStorage, fieldToColumn: modelStorage.fields },
          junctionColumns: through.parentColumns,
          junctionColumnsLabel: 'through.parentColumns',
          junctionNamespaceId: through.namespaceId,
          junctionTable: through.table,
        });
        // Child side: the junction's childColumns join the target model's
        // targetColumns. Length and junction-column existence are checked
        // regardless; a cross-space target lives in another contract, so its
        // column existence and type are checked only when it is resolvable here.
        const targetModel =
          relation.to.space === undefined
            ? contract.domain.namespaces[relation.to.namespace]?.models[relation.to.model]
            : undefined;
        const targetModelSide =
          targetModel === undefined
            ? undefined
            : {
                storage: blindCast<SqlTableOrViewModelStorage, 'SQL contract model storage'>(
                  targetModel.storage,
                ),
              };
        validateThroughJoinSide({
          dataTypes,
          contract,
          qualifiedName,
          modelColumns: through.targetColumns,
          modelColumnsLabel: 'through.targetColumns',
          ...ifDefined('model', targetModelSide),
          junctionColumns: through.childColumns,
          junctionColumnsLabel: 'through.childColumns',
          junctionNamespaceId: through.namespaceId,
          junctionTable: through.table,
        });
      }
    }
  }
}
