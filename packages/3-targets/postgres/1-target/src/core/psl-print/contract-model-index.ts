import type { Contract, ContractModelBase, CrossReference } from '@internal/contract/types';
import { canonicalizeJson } from '@internal/framework-components/utils';
import { discriminatorValueSet } from '@internal/sql-contract/check-expressions';
import type {
  ForeignKey,
  SqlStorage,
  SqlTableOrViewModelStorage,
  StorageColumn,
  StorageTable,
  StorageView,
} from '@internal/sql-contract/types';
import { assertDefined } from '@internal/utils/assertions';
import { blindCast } from '@internal/utils/casts';

interface NamedSource {
  readonly namespaceId: string;
  /** The name of the table or view. */
  readonly sourceName: string;
  readonly columns: Readonly<Record<string, StorageColumn>>;
}

interface TableSource extends NamedSource {
  readonly sourceKind: 'table';
  readonly table: StorageTable;
}

interface ViewSource extends NamedSource {
  readonly sourceKind: 'view';
  readonly view: StorageView;
}

interface MappedModel {
  readonly name: string;
  readonly storage: SqlTableOrViewModelStorage;
  readonly model: ContractModelBase;
  /** Column name → field name, the inverse of `storage.fields`. */
  readonly fieldNamesByColumn: ReadonlyMap<string, string>;
  /** The columns this model's own fields occupy. */
  readonly ownColumns: ReadonlySet<string>;
}

/** One domain model paired with the storage table it is bridged to. */
export type ModelWithTable = TableSource & MappedModel;

/** One domain model paired with the database view it is read from. */
export type ModelWithView = ViewSource & MappedModel;

export type IndexedModel = ModelWithTable | ModelWithView;

export function isStoredInTable(entry: IndexedModel): entry is ModelWithTable {
  return entry.sourceKind === 'table';
}

/** How a model relates to a polymorphic base, when it is a variant of one. */
export interface VariantInfo {
  readonly base: ModelWithTable;
  readonly value: string;
  /** The variant shares the base's table (single-table inheritance). */
  readonly singleTable: boolean;
}

export function modelCoordinate(namespaceId: string, modelName: string): string {
  return JSON.stringify([namespaceId, modelName]);
}

export function modelStorageOf(model: ContractModelBase): SqlTableOrViewModelStorage {
  return blindCast<SqlTableOrViewModelStorage, 'SQL contract model storage'>(model.storage);
}

/** The table or view a model's storage names. */
export function sourceOf(storage: SqlTableOrViewModelStorage): {
  readonly kind: 'table' | 'view';
  readonly name: string;
} {
  return 'view' in storage
    ? { kind: 'view', name: storage.view }
    : { kind: 'table', name: storage.table };
}

/** The tables and views of a namespace, each of which a model can be read from. */
export function sourcesOf(
  contract: Contract<SqlStorage>,
  namespaceId: string,
): readonly (TableSource | ViewSource)[] {
  const { table = {}, view = {} } = contract.storage.namespaces[namespaceId]?.entries ?? {};
  return [
    ...Object.entries(table).map(
      ([sourceName, entry]): TableSource => ({
        sourceKind: 'table',
        namespaceId,
        sourceName,
        columns: entry.columns,
        table: entry,
      }),
    ),
    ...Object.entries(view).map(
      ([sourceName, entry]): ViewSource => ({
        sourceKind: 'view',
        namespaceId,
        sourceName,
        columns: entry.columns,
        view: entry,
      }),
    ),
  ];
}

/**
 * Every domain model of the contract, in declaration order, with its storage table or its view.
 * Contract validation has checked that each exists, in the namespace of the model.
 */
export function indexContractModels(contract: Contract<SqlStorage>): readonly IndexedModel[] {
  const entries: IndexedModel[] = [];
  for (const [namespaceId, domainNamespace] of Object.entries(contract.domain.namespaces)) {
    for (const [name, model] of Object.entries(domainNamespace.models)) {
      const storage = modelStorageOf(model);
      const { kind: sourceKind, name: sourceName } = sourceOf(storage);
      const source = sourcesOf(contract, storage.namespaceId).find(
        (candidate) => candidate.sourceKind === sourceKind && candidate.sourceName === sourceName,
      );
      assertDefined(
        source,
        `model "${namespaceId}.${name}" names the ${sourceKind} "${storage.namespaceId}"."${sourceName}", which the storage does not declare`,
      );
      const fields = Object.entries(storage.fields);
      entries.push({
        ...source,
        name,
        storage,
        model,
        fieldNamesByColumn: new Map(fields.map(([fieldName, field]) => [field.column, fieldName])),
        ownColumns: new Set(fields.map(([, field]) => field.column)),
      });
    }
  }
  return entries;
}

/** Models keyed by their `(namespace, model)` coordinate. */
export function modelsByCoordinate<Entry extends IndexedModel>(
  entries: readonly Entry[],
): ReadonlyMap<string, Entry> {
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
    singleTable: base.namespaceId === entry.namespaceId && base.sourceName === entry.sourceName,
  };
}

/** The columns the PSL source adds to a multi-table variant's table: its base's primary key. */
export function variantLinkColumns(
  entry: IndexedModel,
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
    fk.target.tableName === variant.base.sourceName &&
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
  entry: IndexedModel,
): { readonly name: string; readonly values: readonly string[] } | undefined {
  const { discriminator, variants } = entry.model;
  if (discriminator === undefined || variants === undefined) return undefined;
  const derived = discriminatorValueSet(entry.name, discriminator.field, Object.keys(variants));
  const columnName = entry.storage.fields[discriminator.field]?.column;
  const valueSet = columnName === undefined ? undefined : entry.columns[columnName]?.valueSet;
  return valueSet?.entityName === derived.name && valueSet.namespaceId === entry.namespaceId
    ? derived
    : undefined;
}
