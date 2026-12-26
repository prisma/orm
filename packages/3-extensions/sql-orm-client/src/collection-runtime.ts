import type { Contract } from '@internal/contract/types';
import { type AsyncIterableResult, rowsOnFirstRead } from '@internal/framework-components/runtime';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { RuntimeScope } from '@internal/sql-relational-core/types';
import { callerField } from './collection-column-mapping';
import {
  columnOfCallerField,
  getModelColumnFields,
  getModelFieldColumns,
  getOwnColumnFields,
  POLYMORPHIC_DISCRIMINATOR_ALIAS,
  type PolymorphismInfo,
  type PolymorphismVariantInfo,
} from './collection-contract';
import {
  type CollectionTables,
  requireVariantTable,
  variantColumnLabel,
} from './collection-tables';
import type { AliasedTable } from './table-scope';
import type { CollectionContext } from './types';

export interface RowEnvelope {
  readonly raw: Record<string, unknown>;
  readonly mapped: Record<string, unknown>;
}

export function stripHiddenMappedFields(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  mapped: Record<string, unknown>,
  hiddenColumns: readonly string[],
): void {
  if (hiddenColumns.length === 0) {
    return;
  }

  const columnToField = getModelColumnFields(contract, namespaceId, modelName);
  for (const hiddenColumn of hiddenColumns) {
    const fieldName = Object.hasOwn(columnToField, hiddenColumn)
      ? columnToField[hiddenColumn]
      : undefined;
    if (fieldName !== undefined) delete mapped[fieldName];
  }
}

export function createRowEnvelope(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  raw: Record<string, unknown>,
): RowEnvelope {
  return {
    raw,
    mapped: mapStorageRowToModelFields(contract, namespaceId, modelName, raw),
  };
}

export function mapStorageRowToModelFields(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  row: Record<string, unknown>,
): Record<string, unknown> {
  return mapKnownColumnNames(row, getModelColumnFields(contract, namespaceId, modelName));
}

export function createStorageRowMapper(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
): (row: Record<string, unknown>) => Record<string, unknown> {
  return columnRenamer(getModelColumnFields(contract, namespaceId, modelName));
}

/** Does what {@link mapKnownColumnNames} does, for many rows. The rows of a result have the same columns, so their fields are looked up for the first row, and again only when a row has other columns. */
function columnRenamer(
  columnToField: Readonly<Record<string, string>>,
): (row: Record<string, unknown>) => Record<string, unknown> {
  let known: readonly string[] = [];
  let renames: readonly { readonly column: string; readonly field: string }[] = [];
  return (row) => {
    const columns = Object.keys(row);
    if (!sameNames(columns, known)) {
      known = columns;
      renames = columns.flatMap((column) => {
        const field = Object.hasOwn(columnToField, column) ? columnToField[column] : undefined;
        return field === undefined ? [] : [{ column, field }];
      });
    }
    const mapped: Record<string, unknown> = {};
    for (const { column, field } of renames) mapped[field] = row[column];
    return mapped;
  };
}

function sameNames(names: readonly string[], others: readonly string[]): boolean {
  if (names.length !== others.length) return false;
  for (let index = 0; index < names.length; index++) {
    if (names[index] !== others[index]) return false;
  }
  return true;
}

const mergedColumnToFieldCache = new WeakMap<object, Map<string, Record<string, string>>>();

function getMergedColumnToFieldMap(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  baseModelName: string,
  variant: PolymorphismVariantInfo,
  variantTable: AliasedTable | undefined,
): Record<string, string> {
  const cacheKey = `${namespaceId}:${baseModelName}:${variant.value}:${variantTable?.alias ?? ''}`;
  let perContract = mergedColumnToFieldCache.get(contract);
  if (!perContract) {
    perContract = new Map();
    mergedColumnToFieldCache.set(contract, perContract);
  }
  const cached = perContract.get(cacheKey);
  if (cached) return cached;

  const baseMap = getModelColumnFields(contract, namespaceId, baseModelName);
  const variantMap = getOwnColumnFields(contract, variant.namespaceId, variant.modelName);

  const merged: Record<string, string> = { ...baseMap };
  for (const [col, field] of Object.entries(variantMap)) {
    if (variantTable) {
      merged[variantColumnLabel(variantTable, col)] = field;
    } else {
      merged[col] = field;
    }
  }

  perContract.set(cacheKey, merged);
  return merged;
}

function ownValue(row: Record<string, unknown>, column: string): unknown {
  return Object.hasOwn(row, column) ? row[column] : undefined;
}

function variantTableOf(
  tables: CollectionTables,
  variant: PolymorphismVariantInfo,
): AliasedTable | undefined {
  return variant.strategy === 'mti' ? requireVariantTable(tables, variant.value) : undefined;
}

export function mapPolymorphicRow(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  baseModelName: string,
  polyInfo: PolymorphismInfo,
  tables: CollectionTables,
  row: Record<string, unknown>,
  variantValue?: string,
): Record<string, unknown> {
  const discriminatorValue =
    ownValue(row, polyInfo.discriminatorColumn) ?? row[POLYMORPHIC_DISCRIMINATOR_ALIAS];
  const selectedValue = variantValue ?? discriminatorValue;
  const variant =
    typeof selectedValue === 'string' ? polyInfo.variants.get(selectedValue) : undefined;

  if (!variant) {
    return mapKnownColumnNames(row, getModelColumnFields(contract, namespaceId, baseModelName));
  }

  const mergedMap = getMergedColumnToFieldMap(
    contract,
    namespaceId,
    baseModelName,
    variant,
    variantTableOf(tables, variant),
  );
  return mapKnownColumnNames(row, mergedMap);
}

export function createPolymorphicRowMapper(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  baseModelName: string,
  polyInfo: PolymorphismInfo,
  tables: CollectionTables,
  variantValue?: string,
): (row: Record<string, unknown>) => Record<string, unknown> {
  const baseMapper = captureColumnMapper(() =>
    getModelColumnFields(contract, namespaceId, baseModelName),
  );
  const mappersByValue = new Map<string, typeof baseMapper>();
  let pinnedMapper = baseMapper;
  for (const [value, variant] of polyInfo.variants) {
    if (variantValue && value !== variantValue) continue;
    const mapper = captureColumnMapper(() =>
      getMergedColumnToFieldMap(
        contract,
        namespaceId,
        baseModelName,
        variant,
        variantTableOf(tables, variant),
      ),
    );
    if (variantValue) pinnedMapper = mapper;
    mappersByValue.set(value, mapper);
  }
  const discriminatorColumn = polyInfo.discriminatorColumn;
  return (row) => {
    const value = ownValue(row, discriminatorColumn) ?? row[POLYMORPHIC_DISCRIMINATOR_ALIAS];
    const mapper = variantValue
      ? pinnedMapper
      : typeof value === 'string'
        ? (mappersByValue.get(value) ?? baseMapper)
        : baseMapper;
    return mapper(row);
  };
}

function captureColumnMapper(
  resolve: () => Readonly<Record<string, string>>,
): (row: Record<string, unknown>) => Record<string, unknown> {
  try {
    return columnRenamer(resolve());
  } catch (error) {
    return () => {
      throw error;
    };
  }
}

/** Maps a row from columns to fields. A column no field maps is dropped. */
function mapKnownColumnNames(
  row: Record<string, unknown>,
  columns: Readonly<Record<string, string>>,
): Record<string, unknown> {
  const mapped: Record<string, unknown> = {};
  for (const [col, val] of Object.entries(row)) {
    const field = Object.hasOwn(columns, col) ? columns[col] : undefined;
    if (field !== undefined) {
      mapped[field] = val;
    }
  }
  return mapped;
}

/** Refuses any name in `data` with a value that is not a field of the model, as `mapModelDataToStorageRow` would, before anything reads or writes a row. */
export function assertModelFieldNames(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  data: Readonly<Record<string, unknown>>,
  variantValue?: string,
): void {
  for (const [fieldName, value] of Object.entries(data)) {
    if (value !== undefined) callerField(contract, namespaceId, modelName, variantValue, fieldName);
  }
}

export function mapModelDataToStorageRow(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  row: Record<string, unknown>,
): Record<string, unknown> {
  const fieldColumns = getModelFieldColumns(contract, namespaceId, modelName);
  const mapped: Record<string, unknown> = {};
  for (const [fieldName, value] of Object.entries(row)) {
    if (value === undefined) {
      continue;
    }
    mapped[columnOfCallerField(contract, namespaceId, fieldColumns, modelName, fieldName)] = value;
  }
  return mapped;
}

/** The rows that `read` resolves to. It runs on the first read. */
export function rowsReadBy<Row>(read: () => Promise<readonly Row[]>): AsyncIterableResult<Row> {
  return rowsOnFirstRead((rows: readonly Row[]) => rows, { open: read });
}

export async function acquireRuntimeScope(
  runtime: CollectionContext<Contract<SqlStorage>>['runtime'],
): Promise<{
  scope: RuntimeScope;
  release?: () => Promise<void>;
}> {
  if (typeof runtime.connection !== 'function') {
    return { scope: runtime };
  }

  const connection = await runtime.connection();
  const release = connection.release;
  if (typeof release === 'function') {
    return {
      scope: connection,
      release: () => release.call(connection) ?? Promise.resolve(),
    };
  }

  return { scope: connection };
}
