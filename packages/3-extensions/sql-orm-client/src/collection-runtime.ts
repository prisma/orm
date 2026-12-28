import type { Contract } from '@internal/contract/types';
import { AsyncIterableResult, runtimeError } from '@internal/framework-components/runtime';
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
  const columnToField = getModelColumnFields(contract, namespaceId, modelName);
  return (row) => mapKnownColumnNames(row, columnToField);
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
    const columns = resolve();
    return (row) => mapKnownColumnNames(row, columns);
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

const EMPTY_ORM_GENERATOR: AsyncGenerator<never, void, unknown> = {
  next: () => Promise.resolve({ done: true, value: undefined }),
  return: () => Promise.resolve({ done: true, value: undefined }),
  throw: (error: unknown) => Promise.reject(error),
  [Symbol.asyncIterator]() {
    return this;
  },
  [Symbol.asyncDispose]() {
    return Promise.resolve();
  },
};

export class BufferedOrmRowsResult<Row> extends AsyncIterableResult<Row> {
  readonly #createGenerator: () => AsyncGenerator<Row, void, unknown>;
  readonly #readAll: () => Promise<Row[]>;
  #consumedBy: 'bufferedArray' | 'iterator' | undefined;
  #bufferedArrayPromise: Promise<Row[]> | undefined;

  constructor(
    createGenerator: () => AsyncGenerator<Row, void, unknown>,
    readAll: () => Promise<Row[]>,
  ) {
    super(EMPTY_ORM_GENERATOR);
    this.#createGenerator = createGenerator;
    this.#readAll = readAll;
  }

  override [Symbol.asyncIterator](): AsyncIterator<Row> {
    if (this.#consumedBy !== undefined) {
      throw runtimeError(
        'RUNTIME.ITERATOR_CONSUMED',
        `AsyncIterableResult iterator has already been consumed via ${this.#consumedBy === 'bufferedArray' ? 'toArray()/then()' : 'for-await loop'}. Each AsyncIterableResult can only be iterated once.`,
        {
          consumedBy: this.#consumedBy,
          suggestion:
            this.#consumedBy === 'bufferedArray'
              ? 'If you need to iterate multiple times, store the results from toArray() in a variable and reuse that.'
              : 'If you need to iterate multiple times, use toArray() to collect all results first.',
        },
      );
    }
    this.#consumedBy = 'iterator';
    return this.#createGenerator();
  }

  override toArray(): Promise<Row[]> {
    if (this.#consumedBy === 'iterator') {
      return Promise.reject(
        runtimeError(
          'RUNTIME.ITERATOR_CONSUMED',
          'AsyncIterableResult iterator has already been consumed via for-await loop. Each AsyncIterableResult can only be iterated once.',
          {
            consumedBy: this.#consumedBy,
            suggestion:
              'The iterator was already consumed by a for-await loop. Use toArray() or await the result before iterating.',
          },
        ),
      );
    }
    if (this.#bufferedArrayPromise !== undefined) {
      return this.#bufferedArrayPromise;
    }
    this.#consumedBy = 'bufferedArray';
    try {
      this.#bufferedArrayPromise = Promise.resolve(this.#readAll());
    } catch (error) {
      this.#bufferedArrayPromise = Promise.reject(error);
    }
    return this.#bufferedArrayPromise;
  }
}

export function mapResultRows<TIn, TOut>(
  result: AsyncIterableResult<TIn>,
  mapper: (value: TIn) => TOut,
): AsyncIterableResult<TOut> {
  return new BufferedOrmRowsResult(
    async function* (): AsyncGenerator<TOut, void, unknown> {
      for await (const value of result) {
        yield mapper(value);
      }
    },
    async () => {
      const items = await result.toArray();
      const out = new Array<TOut>(items.length);
      let i = 0;
      for (const item of items) {
        out[i++] = mapper(item);
      }
      return out;
    },
  );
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
