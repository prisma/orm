import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import { ifDefined } from '@internal/utils/defined';
import type { Simplify } from '@internal/utils/types';
import { callerColumn } from '../collection-column-mapping';
import {
  columnOfCallerField,
  getModelAndVariantFieldColumns,
  getModelFieldColumns,
  getOwnFieldColumns,
  type PolymorphismInfo,
  type PolymorphismVariantInfo,
  resolvePolymorphismInfo,
} from '../collection-contract';
import type { DescribeCollectionRowsOptions } from '../collection-dispatch';
import { mapModelDataToStorageRow } from '../collection-runtime';
import { ormError } from '../orm-errors';
import type { ParsedMutationInput } from '../relation-mutations';
import type { AliasedTable } from '../table-scope';
import type { Model } from './model-statements';
import type { BeforeWrite } from './nested-mutations';

type ModelData = Readonly<Record<string, unknown>>;

type MtiVariantInfo = Simplify<PolymorphismVariantInfo & { readonly strategy: 'mti' }>;

export interface MtiCreateContext {
  readonly polyInfo: PolymorphismInfo;
  readonly variant: MtiVariantInfo;
  readonly baseFieldToColumn: Readonly<Record<string, string>>;
  readonly variantFieldToColumn: Readonly<Record<string, string>>;
  readonly mergedFieldToColumn: Readonly<Record<string, string>>;
}

export interface VariantCreateRow {
  readonly base: Readonly<Record<string, unknown>>;
  readonly variant: Readonly<Record<string, unknown>>;
  readonly relationMutations: ParsedMutationInput['relationMutations'];
}

const nothingBefore: BeforeWrite = { keys: [], nullColumns: {}, unlinksAfterWrite: false };

export function modelOf(collection: DescribeCollectionRowsOptions): Model {
  const { modelName, namespaceId, state } = collection;
  return { namespaceId, modelName, tables: state.tables };
}

export function createRowsOf(
  collection: DescribeCollectionRowsOptions,
  rows: readonly ModelData[],
): Record<string, unknown>[] {
  const model = modelOf(collection);
  const defaultValueCache = new Map<string, unknown>();
  return rows.map((row) =>
    createRowOf(collection.context, model, collection.state.variantValue, row, defaultValueCache),
  );
}

export function createRowOf(
  context: ExecutionContext,
  model: Model,
  variantValue: string | undefined,
  row: ModelData,
  defaultValueCache: Map<string, unknown> | undefined,
): Record<string, unknown> {
  const { namespaceId, tableName } = model.tables.root.storage;
  return withCreateDefaults(
    context,
    namespaceId,
    tableName,
    mappedCreateRow(context.contract, model, variantValue, row),
    defaultValueCache,
  );
}

export function withCreateDefaults(
  context: ExecutionContext,
  namespaceId: string,
  tableName: string,
  values: Readonly<Record<string, unknown>>,
  defaultValueCache: Map<string, unknown> | undefined,
): Record<string, unknown> {
  const withDefaults = { ...values };
  for (const applied of context.applyMutationDefaults({
    op: 'create',
    entry: tableName,
    namespace: namespaceId,
    values,
    ...ifDefined('defaultValueCache', defaultValueCache),
  })) {
    withDefaults[applied.field] = applied.value;
  }
  return withDefaults;
}

function mappedCreateRow(
  contract: Contract<SqlStorage>,
  model: Model,
  variantValue: string | undefined,
  row: ModelData,
): Record<string, unknown> {
  const { namespaceId, modelName } = model;
  const polyInfo =
    variantValue === undefined
      ? undefined
      : resolvePolymorphismInfo(contract, namespaceId, modelName);
  const variant = variantValue === undefined ? undefined : polyInfo?.variants.get(variantValue);
  if (polyInfo === undefined || variant === undefined) {
    return mapModelDataToStorageRow(contract, namespaceId, modelName, row);
  }
  const mergedFieldToColumn = getModelAndVariantFieldColumns(
    contract,
    namespaceId,
    modelName,
    variant.value,
  );
  const mapped: Record<string, unknown> = {};
  for (const [fieldName, value] of Object.entries(row)) {
    if (value === undefined) continue;
    mapped[
      columnOfCallerField(
        contract,
        variant.namespaceId,
        mergedFieldToColumn,
        variant.modelName,
        fieldName,
      )
    ] = value;
  }
  mapped[polyInfo.discriminatorColumn] = variant.value;
  return mapped;
}

export function mtiCreateContextOf(
  collection: DescribeCollectionRowsOptions,
): MtiCreateContext | undefined {
  const { context, modelName, namespaceId, state } = collection;
  const { contract } = context;
  const { variantValue } = state;
  if (!variantValue) return undefined;

  const polyInfo = resolvePolymorphismInfo(contract, namespaceId, modelName);
  if (!polyInfo) return undefined;

  const variant = polyInfo.variants.get(variantValue);
  if (!isMtiVariantInfo(variant)) return undefined;

  return {
    polyInfo,
    variant,
    baseFieldToColumn: getModelFieldColumns(contract, namespaceId, modelName),
    variantFieldToColumn: getOwnFieldColumns(contract, variant.namespaceId, variant.modelName),
    mergedFieldToColumn: getModelAndVariantFieldColumns(
      contract,
      namespaceId,
      modelName,
      variant.value,
    ),
  };
}

function isMtiVariantInfo(variant: PolymorphismVariantInfo | undefined): variant is MtiVariantInfo {
  return variant?.strategy === 'mti';
}

export function variantCreateRowsOf(
  collection: DescribeCollectionRowsOptions,
  mti: MtiCreateContext,
  variantTable: AliasedTable,
  rows: readonly ParsedMutationInput[],
): VariantCreateRow[] {
  const { context, namespaceId, state } = collection;
  const { contract } = context;
  const { polyInfo, variant, baseFieldToColumn, variantFieldToColumn, mergedFieldToColumn } = mti;
  const baseFieldColumns = new Set(Object.values(baseFieldToColumn));
  const variantFieldColumns = new Set(Object.values(variantFieldToColumn));
  const defaultValueCache = new Map<string, unknown>();
  const base = state.tables.root.storage;

  return rows.map(({ scalarData, relationMutations }) => {
    const allMapped: Record<string, unknown> = {};
    for (const [fieldName, value] of Object.entries(scalarData)) {
      if (value === undefined) continue;
      allMapped[
        columnOfCallerField(
          contract,
          namespaceId,
          mergedFieldToColumn,
          variant.modelName,
          fieldName,
        )
      ] = value;
    }
    allMapped[polyInfo.discriminatorColumn] = variant.value;

    const baseRow: Record<string, unknown> = {};
    const variantRow: Record<string, unknown> = {};
    for (const [column, value] of Object.entries(allMapped)) {
      if (baseFieldColumns.has(column) || column === polyInfo.discriminatorColumn) {
        baseRow[column] = value;
      }
      if (variantFieldColumns.has(column)) {
        variantRow[column] = value;
      }
    }

    return {
      base: withCreateDefaults(
        context,
        base.namespaceId,
        base.tableName,
        baseRow,
        defaultValueCache,
      ),
      variant: withCreateDefaults(
        context,
        variantTable.storage.namespaceId,
        variantTable.storage.tableName,
        variantRow,
        defaultValueCache,
      ),
      relationMutations,
    };
  });
}

/** The values an update writes: to the base table, and to the own table of the variant the collection is narrowed to, which is empty for a variant that shares the base table. */
export interface UpdateValues {
  readonly base: Readonly<Record<string, unknown>>;
  readonly variant: Readonly<Record<string, unknown>>;
  readonly variantTable: AliasedTable | undefined;
}

export function updatesNothing({ base, variant }: UpdateValues): boolean {
  return Object.keys(base).length === 0 && Object.keys(variant).length === 0;
}

export function updateValuesOf(
  collection: DescribeCollectionRowsOptions,
  data: ModelData,
): UpdateValues {
  const { base, variant, variantTable } = mappedUpdateRow(collection, data);
  if (variantTable === undefined) {
    return { base: withUpdateDefaults(collection, base, nothingBefore), variant, variantTable };
  }
  return {
    base: { ...base, ...updateDefaultsOf(collection.context, modelOf(collection), base) },
    variant: withVariantUpdateDefaults(collection, variant, variantTable),
    variantTable,
  };
}

/** The values written to a variant's own table, with the defaults its columns take on an update. */
export function withVariantUpdateDefaults(
  collection: DescribeCollectionRowsOptions,
  values: Readonly<Record<string, unknown>>,
  variantTable: AliasedTable,
): Record<string, unknown> {
  const model = modelOf(collection);
  return {
    ...values,
    ...updateDefaultsOf(
      collection.context,
      { ...model, tables: { ...model.tables, root: variantTable } },
      values,
    ),
  };
}

export function mappedUpdateRow(
  collection: DescribeCollectionRowsOptions,
  data: ModelData,
): UpdateValues {
  const { context, modelName, namespaceId, state } = collection;
  const discriminator = resolvePolymorphismInfo(
    context.contract,
    namespaceId,
    modelName,
  )?.discriminatorField;
  if (
    discriminator !== undefined &&
    Object.hasOwn(data, discriminator) &&
    data[discriminator] !== undefined
  ) {
    throw ormError(
      'ORM.FIELD_IMMUTABLE',
      `Update data for model "${modelName}" cannot set its discriminator "${discriminator}"`,
      { meta: { model: modelName, field: discriminator } },
    );
  }
  const base: Record<string, unknown> = {};
  const variant: Record<string, unknown> = {};
  let variantTable: AliasedTable | undefined;
  for (const [fieldName, value] of Object.entries(data)) {
    if (value === undefined) continue;
    const { table, column } = callerColumn(
      context.contract,
      namespaceId,
      modelName,
      state.tables,
      state.variantValue,
      fieldName,
    );
    if (table === state.tables.root) {
      base[column] = value;
    } else {
      variant[column] = value;
      variantTable = table;
    }
  }
  return { base, variant, variantTable };
}

export function withUpdateDefaults(
  collection: DescribeCollectionRowsOptions,
  set: Readonly<Record<string, unknown>>,
  before: BeforeWrite,
): Record<string, unknown> {
  const values: Record<string, unknown> = { ...set, ...before.nullColumns };
  const keyColumns = before.keys.flatMap(({ columns }) =>
    columns.map(([, target]) => target.alias),
  );
  const written = { ...Object.fromEntries(keyColumns.map((column) => [column, true])), ...values };
  if (Object.keys(written).length === 0) {
    return values;
  }
  return { ...values, ...updateDefaultsOf(collection.context, modelOf(collection), written) };
}

export function updateDefaultsOf(
  context: ExecutionContext,
  model: Model,
  written: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const { namespaceId, tableName } = model.tables.root.storage;
  return Object.fromEntries(
    context
      .applyMutationDefaults({
        op: 'update',
        entry: tableName,
        namespace: namespaceId,
        values: written,
      })
      .map((applied) => [applied.field, applied.value]),
  );
}
