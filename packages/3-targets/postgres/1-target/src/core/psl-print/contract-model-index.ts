import type { Contract, ContractModelBase, CrossReference } from '@internal/contract/types';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import { UNBOUND_PSL_NAMESPACE_NAME } from '@internal/framework-components/psl-ast';
import { canonicalizeJson } from '@internal/framework-components/utils';
import { discriminatorValueSet } from '@internal/sql-contract/check-expressions';
import type {
  ForeignKey,
  SqlModelStorage,
  SqlStorage,
  StorageTable,
} from '@internal/sql-contract/types';
import { assertDefined } from '@internal/utils/assertions';
import { blindCast } from '@internal/utils/casts';
import { createUniqueFieldName } from '../psl-build/unique-name';

/** One domain model paired with the storage table it is bridged to. */
export interface ModelWithTable {
  readonly namespaceId: string;
  readonly name: string;
  readonly tableName: string;
  readonly storage: SqlModelStorage;
  readonly model: ContractModelBase;
  readonly table: StorageTable;
  /** Column name → field name, the inverse of `storage.fields`. */
  readonly fieldNamesByColumn: ReadonlyMap<string, string>;
  /** The columns this model's own fields occupy. */
  readonly ownColumns: ReadonlySet<string>;
  /** A model block that declares storage only, without a client model. */
  readonly ignored?: boolean;
  /** Physical columns that have no domain field, with their PSL-only field names. */
  readonly ignoredFieldNamesByColumn?: ReadonlyMap<string, string>;
}

/** How a model relates to a polymorphic base, when it is a variant of one. */
export interface VariantInfo {
  readonly base: ModelWithTable;
  readonly value: string;
  /** The variant shares the base's table (single-table inheritance). */
  readonly singleTable: boolean;
}

/** The name a contract namespace is written under in PSL. */
export function pslNamespaceName(namespaceId: string): string {
  return namespaceId === UNBOUND_NAMESPACE_ID ? UNBOUND_PSL_NAMESPACE_NAME : namespaceId;
}

export function modelCoordinate(namespaceId: string, modelName: string): string {
  return JSON.stringify([namespaceId, modelName]);
}

/**
 * Every domain model of the contract, in declaration order, with its storage table. Contract
 * validation has checked that each model's table exists, in the namespace of the model.
 */
export function indexContractModels(contract: Contract<SqlStorage>): readonly ModelWithTable[] {
  const entries: ModelWithTable[] = [];
  for (const [namespaceId, domainNamespace] of Object.entries(contract.domain.namespaces)) {
    for (const [name, model] of Object.entries(domainNamespace.models)) {
      const storage = blindCast<SqlModelStorage, 'SQL contract model storage'>(model.storage);
      const table =
        contract.storage.namespaces[storage.namespaceId]?.entries.table?.[storage.table];
      assertDefined(
        table,
        `model "${namespaceId}.${name}" is stored in table "${storage.namespaceId}"."${storage.table}", which the storage does not declare`,
      );
      const fields = Object.entries(storage.fields);
      entries.push({
        namespaceId: storage.namespaceId,
        name,
        tableName: storage.table,
        storage,
        model,
        table,
        fieldNamesByColumn: new Map(fields.map(([fieldName, field]) => [field.column, fieldName])),
        ownColumns: new Set(fields.map(([, field]) => field.column)),
      });
    }
  }
  const byCoordinate = modelsByCoordinate(entries);
  const covered = new Map<StorageTable, Set<string>>();
  for (const entry of entries) {
    const columns = covered.get(entry.table) ?? new Set<string>();
    for (const column of entry.ownColumns) columns.add(column);
    for (const column of variantLinkColumns(entry, variantInfo(entry, byCoordinate)))
      columns.add(column);
    covered.set(entry.table, columns);
  }
  const usedModelNames = new Set([
    ...entries.map((entry) => entry.name),
    ...Object.values(contract.domain.namespaces).flatMap((namespace) =>
      Object.keys(namespace.enum ?? {}),
    ),
    ...Object.values(contract.storage.namespaces).flatMap((namespace) =>
      Object.values(namespace.entries).flatMap((kind) => Object.keys(kind ?? {})),
    ),
  ]);
  for (const [namespaceId, namespace] of Object.entries(contract.storage.namespaces)) {
    for (const [tableName, table] of Object.entries(namespace.entries.table ?? {})) {
      let index = entries.findIndex(
        (entry) => entry.table === table && entry.model.base === undefined,
      );
      if (index < 0) index = entries.findIndex((entry) => entry.table === table);
      let entry = entries[index];
      if (entry === undefined) {
        const name = createUniqueFieldName(storageOnlyName(tableName), usedModelNames);
        usedModelNames.add(name);
        const storage: SqlModelStorage = { namespaceId, table: tableName, fields: {} };
        entry = {
          namespaceId,
          name,
          tableName,
          table,
          storage,
          model: { fields: {}, relations: {}, storage },
          fieldNamesByColumn: new Map(),
          ownColumns: new Set(),
          ignored: true,
        };
        index = entries.length;
        entries.push(entry);
      }
      const usedFieldNames = new Set([
        ...Object.keys(entry.model.fields),
        ...Object.keys(entry.model.relations),
      ]);
      const ignoredFieldNamesByColumn = new Map<string, string>();
      for (const column of Object.keys(table.columns)) {
        if (covered.get(table)?.has(column)) continue;
        const name = createUniqueFieldName(storageOnlyName(column), usedFieldNames);
        usedFieldNames.add(name);
        ignoredFieldNamesByColumn.set(column, name);
      }
      if (ignoredFieldNamesByColumn.size > 0)
        entries[index] = {
          ...entry,
          ignoredFieldNamesByColumn,
          fieldNamesByColumn: new Map([...entry.fieldNamesByColumn, ...ignoredFieldNamesByColumn]),
          ownColumns: new Set([...entry.ownColumns, ...ignoredFieldNamesByColumn.keys()]),
        };
    }
  }
  return entries;
}

function storageOnlyName(physicalName: string): string {
  return `storage_${physicalName}`.replace(/[^\p{L}\p{N}_]+/gu, '_');
}

/** Models keyed by their `(namespace, model)` coordinate. */
export function modelsByCoordinate(
  entries: readonly ModelWithTable[],
): ReadonlyMap<string, ModelWithTable> {
  return new Map(entries.map((entry) => [modelCoordinate(entry.namespaceId, entry.name), entry]));
}

/** A cross reference's coordinate; one into another contract space never matches a model of this contract. */
export function crossReferenceCoordinate(reference: CrossReference): string {
  return reference.space === undefined
    ? modelCoordinate(reference.namespace, reference.model)
    : JSON.stringify([reference.space, reference.namespace, reference.model]);
}

/** The base a variant model extends, with the discriminator value it is stored under. */
export function variantInfo(
  entry: ModelWithTable,
  byCoordinate: ReadonlyMap<string, ModelWithTable>,
): VariantInfo | undefined {
  if (entry.model.base === undefined) return undefined;
  const base = byCoordinate.get(crossReferenceCoordinate(entry.model.base));
  const variants = Object.entries(base?.model.variants ?? {});
  const value = variants.find(
    ([, reference]) => reference.namespace === entry.namespaceId && reference.model === entry.name,
  )?.[0];
  assertDefined(
    base,
    `model "${entry.namespaceId}.${entry.name}" extends a base the contract does not declare`,
  );
  assertDefined(
    value,
    `model "${entry.namespaceId}.${entry.name}" extends base "${base.name}", which does not list it as a variant`,
  );
  return {
    base,
    value,
    singleTable: base.namespaceId === entry.namespaceId && base.tableName === entry.tableName,
  };
}

/** The columns the PSL source adds to a multi-table variant's table: its base's primary key. */
export function variantLinkColumns(
  entry: ModelWithTable,
  variant: VariantInfo | undefined,
): readonly string[] {
  if (variant === undefined || variant.singleTable) return [];
  return (variant.base.table.primaryKey?.columns ?? []).filter(
    (column) => !entry.ownColumns.has(column),
  );
}

/**
 * The foreign key the PSL source synthesizes from a multi-table variant to its base: unnamed, over
 * the base's primary key columns, cascading on delete.
 */
export function isVariantLinkForeignKey(fk: ForeignKey, variant: VariantInfo | undefined): boolean {
  if (variant === undefined || variant.singleTable) return false;
  const baseKey = canonicalizeJson(variant.base.table.primaryKey?.columns ?? []);
  return (
    fk.target.namespaceId === variant.base.namespaceId &&
    fk.target.tableName === variant.base.tableName &&
    fk.target.spaceId === undefined &&
    canonicalizeJson(fk.source.columns) === baseKey &&
    canonicalizeJson(fk.target.columns) === baseKey &&
    fk.name === undefined &&
    fk.onDelete === 'cascade' &&
    fk.onUpdate === undefined
  );
}

/**
 * The value set the PSL source writes for a discriminator, keyed `<Base>.<field>` and holding the variants' values, sorted. A discriminator an enum types keeps the enum's value set, so it writes none.
 */
export function discriminatorValueSetOf(
  entry: ModelWithTable,
): { readonly name: string; readonly values: readonly string[] } | undefined {
  const { discriminator, variants } = entry.model;
  if (discriminator === undefined || variants === undefined) return undefined;
  const derived = discriminatorValueSet(entry.name, discriminator.field, Object.keys(variants));
  const columnName = entry.storage.fields[discriminator.field]?.column;
  const valueSet = columnName === undefined ? undefined : entry.table.columns[columnName]?.valueSet;
  return valueSet?.entityName === derived.name && valueSet.namespaceId === entry.namespaceId
    ? derived
    : undefined;
}
