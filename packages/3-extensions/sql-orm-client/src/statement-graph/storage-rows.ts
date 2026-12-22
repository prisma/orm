import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { ColumnRef } from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import { isExpression } from '@internal/sql-relational-core/expression';
import { ifDefined } from '@internal/utils/defined';
import type { Simplify } from '@internal/utils/types';
import { callerColumn } from '../collection-column-mapping';
import {
  addressedModel,
  addressedName,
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
import {
  assertCreatesThroughVariant,
  assertRequiredVariantFields,
  type CreateMethod,
} from '../write-guards';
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
  readonly variantRelationMutations: ParsedMutationInput['variantRelationMutations'];
}

const nothingBefore: BeforeWrite = { keys: [], nullColumns: {}, unlinksAfterWrite: false };

export function modelOf(collection: DescribeCollectionRowsOptions): Model {
  const { modelName, namespaceId, state } = collection;
  return { namespaceId, modelName, tables: state.tables };
}

export function createRowsOf(
  collection: DescribeCollectionRowsOptions,
  rows: readonly ModelData[],
  method: CreateMethod,
): Record<string, unknown>[] {
  const model = modelOf(collection);
  const defaultValueCache = new Map<string, unknown>();
  return rows.map((row) =>
    createRowOf(
      collection.context,
      model,
      collection.state.variantValue,
      row,
      defaultValueCache,
      method,
    ),
  );
}

export function createRowOf(
  context: ExecutionContext,
  model: Model,
  variantValue: string | undefined,
  row: ModelData,
  defaultValueCache: Map<string, unknown> | undefined,
  method: CreateMethod,
): Record<string, unknown> {
  const { namespaceId, tableName } = model.tables.root.storage;
  return withCreateDefaults(
    context,
    namespaceId,
    tableName,
    mappedCreateRow(context.contract, model, variantValue, row, method),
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
  method: CreateMethod,
): Record<string, unknown> {
  const { namespaceId, modelName } = model;
  assertCreatesThroughVariant(contract, { modelName, namespaceId, variantValue }, method);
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
  assertRequiredVariantFields(contract, modelName, variant, row, method);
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
  method: CreateMethod,
): VariantCreateRow[] {
  const { context, modelName, namespaceId, state } = collection;
  const { contract } = context;
  const { polyInfo, variant, baseFieldToColumn, variantFieldToColumn, mergedFieldToColumn } = mti;
  const baseFieldColumns = new Set(Object.values(baseFieldToColumn));
  const variantFieldColumns = new Set(Object.values(variantFieldToColumn));
  const defaultValueCache = new Map<string, unknown>();
  const base = state.tables.root.storage;

  return rows.map(({ scalarData, relationMutations, variantRelationMutations }) => {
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
    assertRequiredVariantFields(contract, modelName, variant, scalarData, method);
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
      variantRelationMutations,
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
  const { base, variant } = mappedUpdateRow(collection, data);
  const ownTable = ownTableOf(collection);
  const row = rowDefaults(collection.context, [base, variant], []);
  const variantValues =
    ownTable === undefined
      ? {}
      : row.withDefaults(onTable(modelOf(collection), ownTable), variant, nothingBefore);
  return {
    base: row.withDefaults(modelOf(collection), base, nothingBefore),
    variant: variantValues,
    variantTable: Object.keys(variantValues).length === 0 ? undefined : ownTable,
  };
}

/**
 * The own table of the variant the collection is narrowed to, when it has one. A row of such a variant is one row stored in two tables, so an update of either half applies the update defaults of both tables.
 */
export function ownTableOf(collection: DescribeCollectionRowsOptions): AliasedTable | undefined {
  const { tables, variantValue } = collection.state;
  return variantValue === undefined ? undefined : tables.variants.get(variantValue);
}

/** `model` with its statements written to `table`, such as a variant's own table. */
export function onTable(model: Model, table: AliasedTable): Model {
  return { ...model, tables: { ...model.tables, root: table } };
}

/** The variant of `model` with the value `variantValue`, as the model its own relations belong to: on its own table when it has one. */
export function variantModelOf(
  contract: Contract<SqlStorage>,
  { namespaceId, modelName, tables }: Model,
  variantValue: string,
): Model {
  const [variantNamespaceId, variantModelName] = addressedModel(
    contract,
    namespaceId,
    modelName,
    variantValue,
  );
  return {
    namespaceId: variantNamespaceId,
    modelName: variantModelName,
    tables: { ...tables, root: tables.variants.get(variantValue) ?? tables.root },
  };
}

export function mappedUpdateRow(
  collection: DescribeCollectionRowsOptions,
  data: ModelData,
): Pick<UpdateValues, 'base' | 'variant'> {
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
    const model = addressedName(context.contract, namespaceId, modelName, state.variantValue);
    throw ormError(
      'ORM.FIELD_IMMUTABLE',
      `Update data for model "${model}" cannot set its discriminator "${discriminator}"`,
      { meta: { model, field: discriminator } },
    );
  }
  const base: Record<string, unknown> = {};
  const variant: Record<string, unknown> = {};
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
    refuseValueFromOtherTable(collection, fieldName, value, table);
    (table === state.tables.root ? base : variant)[column] = value;
  }
  return { base, variant };
}

/**
 * Refuses an update value that reads a column of the other table of a variant with its own table, such as `priority: f.id`. Each table of such a variant is written by its own statement, which cannot read the other table.
 */
function refuseValueFromOtherTable(
  collection: DescribeCollectionRowsOptions,
  fieldName: string,
  value: unknown,
  table: AliasedTable,
): void {
  const ownTable = ownTableOf(collection);
  if (ownTable === undefined || !isExpression(value)) {
    return;
  }
  const { root } = collection.state.tables;
  const other = table === root ? ownTable : root;
  const read: ColumnRef[] = [];
  value.buildAst().rewrite({
    columnRef: (ref) => {
      if (ref.table === other.alias) read.push(ref);
      return ref;
    },
  });
  const [first] = read;
  if (first === undefined) {
    return;
  }
  const { context, namespaceId, modelName, state } = collection;
  const model = addressedName(context.contract, namespaceId, modelName, state.variantValue);
  throw ormError(
    'ORM.OPERATION_UNSUPPORTED',
    `Cannot set "${fieldName}" of model "${model}" from column "${first.column}" of table "${other.storage.tableName}"`,
    {
      why: `"${fieldName}" is stored in table "${table.storage.tableName}". An update of a variant with its own table writes each of its two tables with its own statement, which cannot read the other table.`,
      fix: 'Read the value first, then pass it to the update, or set the field from a value of its own table.',
      meta: {
        model,
        field: fieldName,
        column: first.column,
        table: other.storage.tableName,
        reason: 'value-reads-other-table',
      },
    },
  );
}

/** A key no column has, which tells `applyMutationDefaults` that the update writes the row, though it sets no column of this table. */
const ROW_IS_WRITTEN = '\u0000';

/**
 * Applies the update defaults of each table a row lives in, for one update of that row. The update writes the row when it sets a value or a foreign key in any of its tables, and then the defaults of all of them apply. An update that only writes related rows applies none.
 */
export function rowDefaults(
  context: ExecutionContext,
  values: readonly Readonly<Record<string, unknown>>[],
  befores: readonly BeforeWrite[],
): {
  readonly withDefaults: (
    model: Model,
    set: Readonly<Record<string, unknown>>,
    before: BeforeWrite,
  ) => Record<string, unknown>;
} {
  const writesRow =
    values.some((set) => Object.keys(set).length > 0) ||
    befores.some(({ keys, nullColumns }) => keys.length > 0 || Object.keys(nullColumns).length > 0);
  const defaultValueCache = new Map<string, unknown>();
  return {
    withDefaults(model, set, before) {
      const written = { ...set, ...before.nullColumns };
      if (!writesRow) {
        return written;
      }
      const keyColumns = before.keys.flatMap(({ columns }) =>
        columns.map(([, target]) => [target.alias, true] as const),
      );
      return {
        ...written,
        ...updateDefaultsOf(
          context,
          model,
          { [ROW_IS_WRITTEN]: true, ...Object.fromEntries(keyColumns), ...written },
          defaultValueCache,
        ),
      };
    },
  };
}

export function updateDefaultsOf(
  context: ExecutionContext,
  model: Model,
  written: Readonly<Record<string, unknown>>,
  defaultValueCache?: Map<string, unknown>,
): Record<string, unknown> {
  const { namespaceId, tableName } = model.tables.root.storage;
  return Object.fromEntries(
    context
      .applyMutationDefaults({
        op: 'update',
        entry: tableName,
        namespace: namespaceId,
        values: written,
        ...ifDefined('defaultValueCache', defaultValueCache),
      })
      .map((applied) => [applied.field, applied.value]),
  );
}

/** Whether an update of a row in `table` gets a default value for one of its columns. */
export function hasUpdateDefault(
  contract: Contract<SqlStorage>,
  { storage }: AliasedTable,
): boolean {
  return (contract.execution?.mutations.defaults ?? []).some(
    ({ ref, onUpdate }) =>
      onUpdate !== undefined &&
      ref.namespace === storage.namespaceId &&
      ref.entry === storage.tableName,
  );
}
