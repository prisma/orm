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

export function createStorageRowMapper(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
): (row: Record<string, unknown>) => Record<string, unknown> {
  return createRowMapper(getModelColumnFields(contract, namespaceId, modelName));
}

/** The columns of a row, and those of them that a field maps, each with its field. The others are left out of the caller's row. */
interface RowMapping {
  readonly columns: readonly string[];
  readonly mappedColumns: readonly { readonly column: string; readonly field: string }[];
}

const noRowMapping: RowMapping = { columns: [], mappedColumns: [] };
const lastRowMapping = new WeakMap<Readonly<Record<string, string>>, RowMapping>();

/** Maps rows from columns to fields; a column no field maps is dropped. The fields are looked up again only when a row has other columns than the row before. The last lookup is also kept for the next query, because most queries of a model return the same columns. */
function createRowMapper(
  columnToField: Readonly<Record<string, string>>,
): (row: Record<string, unknown>) => Record<string, unknown> {
  let previous = lastRowMapping.get(columnToField) ?? noRowMapping;
  return (row) => {
    const columns = Object.keys(row);
    if (!sameNames(columns, previous.columns)) {
      previous = rowMappingOf(columns, columnToField);
      lastRowMapping.set(columnToField, previous);
    }
    const mapped: Record<string, unknown> = {};
    for (const { column, field } of previous.mappedColumns) mapped[field] = row[column];
    return mapped;
  };
}

function rowMappingOf(
  columns: readonly string[],
  columnToField: Readonly<Record<string, string>>,
): RowMapping {
  const mappedColumns = columns.flatMap((column) => {
    const field = Object.hasOwn(columnToField, column) ? columnToField[column] : undefined;
    return field === undefined ? [] : [{ column, field }];
  });
  return { columns, mappedColumns };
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

export function createPolymorphicRowMapper(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  baseModelName: string,
  polyInfo: PolymorphismInfo,
  tables: CollectionTables,
  variantValue?: string,
): (row: Record<string, unknown>) => Record<string, unknown> {
  const baseMapper = captureRowMapper(() =>
    getModelColumnFields(contract, namespaceId, baseModelName),
  );
  const mappersByValue = new Map<string, typeof baseMapper>();
  let pinnedMapper = baseMapper;
  for (const [value, variant] of polyInfo.variants) {
    if (variantValue !== undefined && value !== variantValue) continue;
    const mapper = captureRowMapper(() =>
      getMergedColumnToFieldMap(
        contract,
        namespaceId,
        baseModelName,
        variant,
        variantTableOf(tables, variant),
      ),
    );
    if (variantValue !== undefined) pinnedMapper = mapper;
    mappersByValue.set(value, mapper);
  }
  if (variantValue !== undefined) return pinnedMapper;
  const discriminatorColumn = polyInfo.discriminatorColumn;
  return (row) => {
    const value = ownValue(row, discriminatorColumn) ?? row[POLYMORPHIC_DISCRIMINATOR_ALIAS];
    const mapper = typeof value === 'string' ? mappersByValue.get(value) : undefined;
    return (mapper ?? baseMapper)(row);
  };
}

function captureRowMapper(
  resolve: () => Readonly<Record<string, string>>,
): (row: Record<string, unknown>) => Record<string, unknown> {
  try {
    return createRowMapper(resolve());
  } catch (error) {
    return () => {
      throw error;
    };
  }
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

/** For rows that all have to be there before the first can be given, as when related rows are put into them. `loadAll` is called on the first read. */
export function allRowsOnFirstRead<Row>(
  loadAll: () => Promise<readonly Row[]>,
): AsyncIterableResult<Row> {
  return rowsOnFirstRead((rows: readonly Row[]) => rows, { open: loadAll });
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
