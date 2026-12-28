/**
 * Collection row dispatch.
 *
 * Top-level per-row decoding is performed upstream in `sql-runtime`'s
 * row-yielding async generator, which awaits a row only when one of its codecs
 * has to wait. Include aggregate aliases arrive as parsed JSON payloads, so this
 * file reads embedded child row cells with their codecs' `fromWire` after
 * `JSON.parse` and before mapping storage columns to model fields, as the runtime
 * reads an ordinary row (ADR 254, "Rows the database returns as JSON"). Every
 * `for await` / `.toArray()` consumer below therefore sees plain `T` values, not
 * `Promise<T>`.
 *
 * See `packages/2-sql-family/5-runtime/src/codecs/decoding.ts` for the decode-once-
 * per-row contract; this file is the consumer side of that contract. See also
 * ADR 030 (codecs registry & decode boundary) and `test/codec-async.types.test-d.ts`.
 */

import type { Contract } from '@internal/contract/types';
import {
  AsyncIterableResult,
  isRuntimeError,
  runtimeError,
} from '@internal/framework-components/runtime';
import type { SqlStorage, StorageColumn } from '@internal/sql-contract/types';
import type { Codec, SqlCodecCallContext } from '@internal/sql-relational-core/ast';
import { readsDirectly } from '@internal/sql-relational-core/family-wiring';
import type { Preparable } from '@internal/sql-relational-core/plan';
import type { RuntimeScope } from '@internal/sql-relational-core/types';
import { blindCast } from '@internal/utils/casts';
import { isRecord } from '@internal/utils/guards';
import { InvariantError, isInvariantError } from '@internal/utils/invariant-error';
import { isThenable } from '@internal/utils/promise';
import { resolveAggregate } from './aggregate-codecs';
import { emptyAggregateResult } from './aggregate-empty-result';
import {
  addressedModel,
  fieldOfColumn,
  getColumnsReadOnTable,
  getModelColumnFields,
  isToOneCardinality,
  resolvePolymorphismInfo,
} from './collection-contract';
import {
  BufferedOrmRowsResult,
  createPolymorphicRowMapper,
  createStorageRowMapper,
  mapPolymorphicRow,
  mapResultRows,
  mapStorageRowToModelFields,
  type RowEnvelope,
  stripHiddenMappedFields,
} from './collection-runtime';
import {
  requireVariantTable,
  storageOfColumn,
  variantColumnLabel,
  variantColumnLabelPrefix,
} from './collection-tables';
import { resolveColumn } from './column-codec';
import { combineBranchEntries } from './combine-branches';
import { type CallHashInput, planHashInput } from './orm-call';
import { compileSelect, compileSelectWithIncludes } from './query-plan';
import { queryPlanRows } from './query-plan-rows';
import { RELATED_AGGREGATE_ALIAS } from './query-plan-select';
import type {
  CollectionContext,
  CollectionState,
  IncludeCombineBranch,
  IncludeExpr,
  IncludeScalar,
} from './types';

type CodecExecutionContext = CollectionContext<Contract<SqlStorage>>['context'];

export interface DescribeCollectionRowsOptions {
  context: CodecExecutionContext;
  state: CollectionState;
  modelName: string;
  namespaceId: string;
}

export function describeCollectionRows<Row>(
  options: DescribeCollectionRowsOptions,
): Preparable<Record<string, unknown>, AsyncIterableResult<Row>> {
  const query = describeExecutionRows<Row>(options);
  return { ...query, consume: createPreparedRowsConsumer<Row>(options) };
}

function describeExecutionRows<Row>(
  options: DescribeCollectionRowsOptions,
): Preparable<Record<string, unknown>, AsyncIterableResult<Row>> {
  const { context, state, modelName } = options;
  const { contract } = context;
  const plan =
    state.includes.length === 0
      ? compileSelect(contract, modelName, state)
      : compileSelectWithIncludes(contract, context.aggregateDescriptors, modelName, state);
  return { plan, consume: (rows) => consumeCollectionRows<Row>(options, rows) };
}

export function consumeCollectionRows<Row>(
  options: DescribeCollectionRowsOptions,
  rows: AsyncIterableResult<Record<string, unknown>>,
): AsyncIterableResult<Row> {
  const { context, state, modelName, namespaceId } = options;
  const { contract } = context;
  if (state.includes.length > 0) {
    return consumeIncludeRows<Row>(context, state, namespaceId, modelName, rows);
  }
  const polyInfo = resolvePolymorphismInfo(contract, namespaceId, modelName);
  const mapper = polyInfo
    ? (rawRow: Record<string, unknown>) =>
        blindCast<
          Row,
          'collection row generic is supplied by the caller and matched to the selected model shape'
        >(
          mapPolymorphicRow(
            contract,
            namespaceId,
            modelName,
            polyInfo,
            state.tables,
            rawRow,
            state.variantValue,
          ),
        )
    : (rawRow: Record<string, unknown>) =>
        blindCast<
          Row,
          'collection row generic is supplied by the caller and matched to the selected model shape'
        >(mapStorageRowToModelFields(contract, namespaceId, modelName, rawRow));
  return mapResultRows(rows, mapper);
}

/** The columns of each level of an include tree that other statements read and the caller did not select, and those of the levels below, by the key their rows are attached under. */
export interface HiddenColumns {
  readonly columns: readonly string[];
  readonly nested: ReadonlyMap<string, HiddenColumns>;
}

const noHiddenColumns: HiddenColumns = { columns: [], nested: new Map() };

/** One statement's worth of an include, read with one query per relation: the include itself, or one branch of a `combine()` as an include of its own. Its rows are attached to the parent row under `key`. */
export interface RelatedRead {
  readonly name: string;
  readonly include: IncludeExpr;
}

export function relatedReadsOf(include: IncludeExpr): readonly RelatedRead[] {
  if (include.combine === undefined) {
    return [{ name: include.alias, include }];
  }
  return combineBranchEntries(include.combine).map(([branchName, branch]) => ({
    name: `__prisma_combine__${JSON.stringify([include.alias, branchName])}`,
    include: {
      ...include,
      nested: branch.kind === 'rows' ? branch.state : branch.selector.state,
      scalar: branch.kind === 'rows' ? undefined : branch.selector,
      combine: undefined,
    },
  }));
}

export function readsNoRows(read: RelatedRead): boolean {
  return read.include.nested.limit === 0;
}

export function consumeRowsWithAttachedIncludes<Row>(
  options: DescribeCollectionRowsOptions,
  rows: AsyncIterableResult<Record<string, unknown>>,
  hidden: HiddenColumns,
): AsyncIterableResult<Row> {
  const { context, state, modelName, namespaceId } = options;
  const generator = async function* (): AsyncGenerator<Row, void, unknown> {
    const shape = await attachedIncludeRowShaper(context, namespaceId, modelName, state, hidden);
    for await (const row of rows) {
      yield blindCast<Row, 'collection row generic matches the selected model shape'>(shape(row));
    }
  };
  return new AsyncIterableResult(generator());
}

type RowShaper = (row: Record<string, unknown>) => Record<string, unknown>;
type ReadShaper = (row: Record<string, unknown>) => unknown;

async function attachedIncludeRowShaper(
  context: CodecExecutionContext,
  namespaceId: string,
  modelName: string,
  state: CollectionState,
  hidden: HiddenColumns,
): Promise<RowShaper> {
  const { contract } = context;
  const mapRow = createPreparedMapper(contract, namespaceId, modelName, state);
  const includes: { readonly name: string; readonly shape: ReadShaper }[] = [];
  for (const include of state.includes) {
    includes.push({
      name: include.relationName,
      shape: await relatedIncludeShaper(context, include, hidden),
    });
  }
  return (row) => {
    const mapped = mapRow(row);
    stripHiddenMappedFields(contract, namespaceId, modelName, mapped, hidden.columns);
    for (const { name, shape } of includes) {
      mapped[name] = shape(row);
    }
    return mapped;
  };
}

async function relatedIncludeShaper(
  context: CodecExecutionContext,
  include: IncludeExpr,
  hidden: HiddenColumns,
): Promise<ReadShaper> {
  const reads = relatedReadsOf(include);
  const shapers: ReadShaper[] = [];
  for (const read of reads) {
    shapers.push(await relatedReadShaper(context, read, hidden));
  }
  const [only] = shapers;
  if (include.combine === undefined && only !== undefined) {
    return only;
  }
  const branchNames = Object.keys(include.combine ?? {});
  return (row) =>
    Object.fromEntries(branchNames.map((name, index) => [name, shapers[index]?.(row)]));
}

async function relatedReadShaper(
  context: CodecExecutionContext,
  read: RelatedRead,
  hidden: HiddenColumns,
): Promise<ReadShaper> {
  const { include } = read;
  if (include.scalar !== undefined) {
    const { resolved, codec } = resolveScalarIncludeMetadata(
      context.contract,
      context,
      include.scalar,
    );
    const empty = await emptyAggregateResult(resolved, codec);
    return (row) => {
      const value = attachedRowsOf(row, read)[0]?.[RELATED_AGGREGATE_ALIAS];
      return value === null || value === undefined ? empty : value;
    };
  }
  const shapeChild = await attachedIncludeRowShaper(
    context,
    include.relatedNamespaceId,
    include.relatedModelName,
    include.nested,
    hidden.nested.get(read.name) ?? noHiddenColumns,
  );
  const toOne = isToOneCardinality(include.cardinality);
  return (row) => {
    const children = attachedRowsOf(row, read).map(shapeChild);
    return toOne ? (children[0] ?? null) : children;
  };
}

function attachedRowsOf(
  row: Record<string, unknown>,
  read: RelatedRead,
): readonly Record<string, unknown>[] {
  const related = row[read.name];
  if (Array.isArray(related)) {
    return related;
  }
  if (related === undefined && readsNoRows(read)) {
    return [];
  }
  throw new InvariantError(
    `The rows of include "${read.include.relationName}" were not attached to their parent row`,
  );
}

function deferResolution<T>(resolve: () => T): () => T {
  try {
    const value = resolve();
    return () => value;
  } catch (error) {
    return () => {
      throw error;
    };
  }
}

function createPreparedMapper(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  modelName: string,
  state: CollectionState,
): StorageRowMapper {
  const resolved = deferResolution(() => {
    const polyInfo = resolvePolymorphismInfo(contract, namespaceId, modelName);
    return polyInfo
      ? createPolymorphicRowMapper(
          contract,
          namespaceId,
          modelName,
          polyInfo,
          state.tables,
          state.variantValue,
        )
      : createStorageRowMapper(contract, namespaceId, modelName);
  });
  return (row) => resolved()(row);
}

function createPreparedRowsConsumer<Row>(
  options: DescribeCollectionRowsOptions,
): Preparable<Record<string, unknown>, AsyncIterableResult<Row>>['consume'] {
  const { context, state, namespaceId, modelName } = options;
  const mapRow = createPreparedMapper(context.contract, namespaceId, modelName, state);
  const includes = state.includes.map((include) => createPreparedIncludeConsumer(context, include));
  const castRow = (row: Record<string, unknown>) =>
    blindCast<Row, 'collection row generic matches the selected model shape'>(row);
  if (includes.length === 0) {
    return (rows) => mapResultRows(rows, (row) => castRow(mapRow(row)));
  }
  const anyNeedsSnapshot = deferResolution(() =>
    includes.some((include) => include.needsSnapshot === undefined || include.needsSnapshot()),
  );
  return (rows) => {
    const readAll = async (): Promise<Row[]> => {
      const rawRows = await rows.toArray();
      const len = rawRows.length;
      const out = new Array<Row>(len);
      if (anyNeedsSnapshot()) {
        const mappedRows = new Array<Record<string, unknown>>(len);
        for (let i = 0; i < len; i++) {
          const raw = rawRows[i];
          if (raw !== undefined) mappedRows[i] = mapRow(raw);
        }
        for (let i = 0; i < len; i++) {
          const raw = rawRows[i];
          const mapped = mappedRows[i];
          if (raw === undefined || mapped === undefined) continue;
          for (let j = 0; j < includes.length; j++) {
            const include = includes[j];
            if (include === undefined) continue;
            const val = include.consume(raw[include.alias]);
            mapped[include.name] = isThenable(val) ? await val : val;
          }
          out[i] = castRow(mapped);
        }
        return out;
      }
      for (let i = 0; i < len; i++) {
        const raw = rawRows[i];
        if (raw === undefined) continue;
        const mapped = mapRow(raw);
        for (let j = 0; j < includes.length; j++) {
          const include = includes[j];
          if (include === undefined) continue;
          const val = include.consume(raw[include.alias]);
          mapped[include.name] = isThenable(val) ? await val : val;
        }
        out[i] = castRow(mapped);
      }
      return out;
    };
    return new BufferedOrmRowsResult(async function* () {
      const result = await readAll();
      for (let i = 0; i < result.length; i++) {
        const item = result[i];
        if (item !== undefined) yield item;
      }
    }, readAll);
  };
}

function createPreparedIncludeConsumer(
  context: CodecExecutionContext,
  include: IncludeExpr,
): IncludeConsumer {
  const { contract } = context;
  const { alias, relationName: name } = include;
  if (include.scalar) {
    return {
      name,
      alias,
      consume: createPreparedScalarConsumer(context, include, include.scalar),
      needsSnapshot: () => true,
    };
  }
  if (include.combine) {
    const branches = combineBranchEntries(include.combine).map(([branchName, branch]) => ({
      name: branchName,
      consume:
        branch.kind === 'rows'
          ? createPreparedIncludeConsumer(context, {
              ...include,
              nested: branch.state,
              scalar: undefined,
              combine: undefined,
            }).consume
          : createPreparedScalarConsumer(context, include, branch.selector),
    }));
    return {
      name,
      alias,
      needsSnapshot: () => true,
      consume: async (raw) => {
        const parsed = parseCombineEnvelope(include, raw);
        const result: Record<string, unknown> = {};
        for (const branch of branches) {
          result[branch.name] = await branch.consume(parsed[branch.name]);
        }
        return result;
      },
    };
  }
  const mapRow = createPreparedMapper(
    contract,
    include.relatedNamespaceId,
    include.relatedModelName,
    include.nested,
  );
  const bindings = deferResolution(() => {
    const namespace = include.relatedNamespaceId;
    const keys = new Set(
      getColumnsReadOnTable(
        contract,
        ...addressedModel(
          contract,
          namespace,
          include.relatedModelName,
          include.nested.variantValue,
        ),
        include.relatedTableName,
        namespace,
      ),
    );
    const polyInfo = resolvePolymorphismInfo(contract, namespace, include.relatedModelName);
    for (const variant of polyInfo?.mtiVariants ?? []) {
      const variantTable = requireVariantTable(include.nested.tables, variant.value);
      for (const column of getColumnsReadOnTable(
        contract,
        variantTable.storage.namespaceId,
        variant.modelName,
        variantTable.storage.tableName,
      )) {
        keys.add(variantColumnLabel(variantTable, column));
      }
    }
    return new Map(
      [...keys].map((key) => [
        key,
        deferResolution(() => resolveIncludedColumnBinding(contract, context, include, key)),
      ]),
    );
  });
  const bindingFor = (key: string) => bindings().get(key)?.() ?? null;
  const nested = include.nested.includes.map((child) =>
    createPreparedIncludeConsumer(context, child),
  );
  const toOne = isToOneCardinality(include.cardinality);
  const fused = deferResolution(() =>
    createPreparedIncludedRowDecoder(contract, include, bindingFor),
  );
  const needsSnapshot = deferResolution(() => {
    const decoder = fused();
    if (!decoder || decoder.needsSnapshot()) return true;
    for (let i = 0; i < nested.length; i++) {
      const child = nested[i];
      if (child !== undefined && (child.needsSnapshot === undefined || child.needsSnapshot())) {
        return true;
      }
    }
    return false;
  });
  return {
    name,
    alias,
    needsSnapshot,
    consume: (raw) => {
      const parsedRows = parseIncludedRows(include, raw, false);
      if (parsedRows.length === 0) return toOne ? null : [];
      const decoder = fused();
      if (!decoder || !parsedRows.every(decoder.matches)) {
        const copied = parsedRows.map((item) => ({ ...item }));
        return consumeRowInclude(copied, mapRow, bindingFor, nested, toOne);
      }
      const alreadySnapshotted = needsSnapshot();
      const rows = alreadySnapshotted ? parsedRows.map((item) => ({ ...item })) : parsedRows;
      const mapped = new Array<Record<string, unknown>>(rows.length);
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        if (row === undefined) continue;
        const decoded = decoder.decode(row);
        if (isThenable(decoded)) {
          const safeRows = alreadySnapshotted
            ? rows
            : rows.map((item, idx) => (idx >= i ? { ...item } : item));
          return finishAsyncIncludeRows(
            safeRows,
            i,
            decoded,
            undefined,
            mapped,
            decoder,
            nested,
            toOne,
          );
        }
        for (let j = 0; j < nested.length; j++) {
          const child = nested[j];
          if (child === undefined) continue;
          const childVal = child.consume(row[child.alias]);
          if (isThenable(childVal)) {
            const safeRows = alreadySnapshotted
              ? rows
              : rows.map((item, idx) => (idx >= i ? { ...item } : item));
            return finishAsyncIncludeRows(
              safeRows,
              i,
              decoded,
              { index: j, value: childVal },
              mapped,
              decoder,
              nested,
              toOne,
            );
          }
          decoded[child.name] = childVal;
        }
        mapped[i] = decoded;
      }
      return toOne ? (mapped[0] ?? null) : mapped;
    },
  };
}

async function finishAsyncIncludeRows(
  rows: readonly Record<string, unknown>[],
  startIndex: number,
  currentDecoded: Record<string, unknown> | Promise<Record<string, unknown>>,
  pendingNested: { readonly index: number; readonly value: PromiseLike<unknown> } | undefined,
  mapped: Record<string, unknown>[],
  decoder: PreparedIncludedRowDecoder,
  nested: readonly IncludeConsumer[],
  toOne: boolean,
): Promise<unknown> {
  const firstRow = rows[startIndex];
  if (firstRow !== undefined) {
    const resolved = isThenable(currentDecoded) ? await currentDecoded : currentDecoded;
    const startNested = pendingNested !== undefined ? pendingNested.index : 0;
    for (let j = startNested; j < nested.length; j++) {
      const child = nested[j];
      if (child === undefined) continue;
      resolved[child.name] =
        pendingNested !== undefined && j === pendingNested.index
          ? await pendingNested.value
          : await child.consume(firstRow[child.alias]);
    }
    mapped[startIndex] = resolved;
  }
  for (let i = startIndex + 1; i < rows.length; i++) {
    const row = rows[i];
    if (row === undefined) continue;
    const decoded = decoder.decode(row);
    const resolved = isThenable(decoded) ? await decoded : decoded;
    for (let j = 0; j < nested.length; j++) {
      const child = nested[j];
      if (child === undefined) continue;
      resolved[child.name] = await child.consume(row[child.alias]);
    }
    mapped[i] = resolved;
  }
  return toOne ? (mapped[0] ?? null) : mapped;
}

interface PreparedIncludedRowDecoder {
  readonly matches: (row: Record<string, unknown>) => boolean;
  readonly needsSnapshot: () => boolean;
  readonly decode: (
    row: Record<string, unknown>,
  ) => Record<string, unknown> | Promise<Record<string, unknown>>;
}

interface PreparedDecodeOperation {
  readonly key: string;
  readonly field: string;
  isDirect(): boolean;
  decode(value: unknown): unknown;
}

async function finishAsyncRowDecode(
  result: Record<string, unknown>,
  row: Record<string, unknown>,
  operations: readonly PreparedDecodeOperation[],
  startIndex: number,
  pendingValue: PromiseLike<unknown>,
): Promise<Record<string, unknown>> {
  const firstOp = operations[startIndex];
  if (firstOp !== undefined) {
    result[firstOp.field] = await pendingValue;
  }
  for (let i = startIndex + 1; i < operations.length; i++) {
    const op = operations[i];
    if (op === undefined) continue;
    const read = op.decode(row[op.key]);
    result[op.field] = isThenable(read) ? await read : read;
  }
  return result;
}

function createPreparedIncludedRowDecoder(
  contract: Contract<SqlStorage>,
  include: IncludeExpr,
  bindingFor: (key: string) => IncludedColumnBinding | null,
): PreparedIncludedRowDecoder | undefined {
  const namespace = include.relatedNamespaceId;
  const model = include.relatedModelName;
  if (resolvePolymorphismInfo(contract, namespace, model)) return undefined;
  const columnToField = getModelColumnFields(contract, namespace, model);
  const columns =
    include.nested.selectedFields ??
    getColumnsReadOnTable(contract, namespace, model, include.relatedTableName);
  const aliases = include.nested.includes.map((child) => child.alias);
  const keys = [...columns, ...aliases];
  if (keys.includes('__proto__') || new Set(keys).size !== keys.length) return undefined;
  const operations: PreparedDecodeOperation[] = columns.map((key) => {
    const binding = deferResolution(() => bindingFor(key));
    return {
      key,
      field: fieldOfColumn(columnToField, model, key),
      isDirect(): boolean {
        try {
          const resolved = binding();
          return (
            resolved === null ||
            (resolved.ref.storageColumn.many === false && readsDirectly(resolved.codec))
          );
        } catch {
          return false;
        }
      },
      decode(value: unknown): unknown {
        if (value === null || value === undefined) return value;
        const resolved = binding();
        return resolved ? decodeIncludedColumnValue(resolved, value) : value;
      },
    };
  });
  return {
    matches(row) {
      const actual = Object.keys(row);
      if (actual.length !== keys.length) return false;
      for (let i = 0; i < keys.length; i++) {
        if (actual[i] !== keys[i]) return false;
      }
      return true;
    },
    needsSnapshot() {
      for (let i = 0; i < operations.length; i++) {
        const op = operations[i];
        if (op !== undefined && !op.isDirect()) return true;
      }
      return false;
    },
    decode(row) {
      const result: Record<string, unknown> = {};
      for (let i = 0; i < operations.length; i++) {
        const operation = operations[i];
        if (operation === undefined) continue;
        const read = operation.decode(row[operation.key]);
        if (isThenable(read)) {
          return finishAsyncRowDecode(result, { ...row }, operations, i, read);
        }
        result[operation.field] = read;
      }
      return result;
    },
  };
}

function createPreparedScalarConsumer(
  context: CodecExecutionContext,
  include: IncludeExpr,
  scalar: IncludeScalar<unknown>,
): IncludeConsumer['consume'] {
  const metadata = deferResolution(() =>
    resolveScalarIncludeMetadata(context.contract, context, scalar),
  );
  return (raw) => {
    const { resolved, codec } = metadata();
    return consumeScalarInclude(include, resolved, codec, raw);
  };
}

export async function consumeFirstRow<Row>(rows: AsyncIterableResult<Row>): Promise<Row | null> {
  const result = await rows.toArray();
  return result[0] ?? null;
}

export function describeCollectionFirst<Row>(
  options: DescribeCollectionRowsOptions,
): Preparable<Record<string, unknown>, Promise<Row | null>> {
  const rows = describeCollectionRows<Row>(options);
  return {
    ...rows,
    consume: (source) => consumeFirstRow(rows.consume(source)),
  };
}

export function describeCollectionFirstOrThrow<Row>(
  options: DescribeCollectionRowsOptions,
): Preparable<Record<string, unknown>, Promise<Row>> {
  const rows = describeCollectionRows<Row>(options);
  return {
    ...rows,
    consume: (source) => rows.consume(source).firstOrThrow(),
  };
}

/** The statements a collection read sends. Without includes they are compiled now; with includes, on first use. */
export interface CollectionQuery<Row> {
  /** What the read's cache key digests. */
  readonly hashInput: CallHashInput;
  readonly singleStatement?: boolean;
  rows(scope: RuntimeScope): AsyncIterableResult<Row>;
}

export function describeCollectionQuery<Row>(
  options: DescribeCollectionRowsOptions,
): CollectionQuery<Row> {
  const { context, state, modelName, namespaceId } = options;
  if (state.includes.length === 0) {
    const query = describeExecutionRows<Row>(options);
    return {
      hashInput: planHashInput(() => query.plan),
      singleStatement: true,
      rows: (scope) => runQuery(scope, query),
    };
  }
  resolvePolymorphismInfo(context.contract, namespaceId, modelName);
  let compiled: Preparable<Record<string, unknown>, AsyncIterableResult<Row>> | undefined;
  const query = () => {
    compiled ??= describeExecutionRows<Row>(options);
    return compiled;
  };
  return {
    hashInput: planHashInput(() => query().plan),
    singleStatement: true,
    rows: (scope) => {
      const generator = async function* (): AsyncGenerator<Row, void, unknown> {
        yield* runQuery(scope, query());
      };
      return new AsyncIterableResult(generator());
    },
  };
}

export function runQuery<Result>(
  scope: RuntimeScope,
  query: Preparable<Record<string, unknown>, Result>,
): Result {
  return query.consume(queryPlanRows(scope, query.plan));
}

export function dispatchCollectionRows<Row>(
  options: DescribeCollectionRowsOptions & {
    runtime: CollectionContext<Contract<SqlStorage>>['runtime'];
  },
): AsyncIterableResult<Row> {
  const { runtime, ...descriptionOptions } = options;
  return describeCollectionQuery<Row>(descriptionOptions).rows(runtime);
}

function consumeIncludeRows<Row>(
  context: CodecExecutionContext,
  state: CollectionState,
  namespaceId: string,
  modelName: string,
  rows: AsyncIterableResult<Record<string, unknown>>,
): AsyncIterableResult<Row> {
  const { contract } = context;
  const generator = async function* (): AsyncGenerator<Row, void, unknown> {
    const parentRowsRaw = await rows.toArray();
    if (parentRowsRaw.length === 0) {
      return;
    }

    const polyInfo = resolvePolymorphismInfo(contract, namespaceId, modelName);
    const parentRows: RowEnvelope[] = parentRowsRaw.map((row) => {
      const mapped = polyInfo
        ? mapPolymorphicRow(
            contract,
            namespaceId,
            modelName,
            polyInfo,
            state.tables,
            row,
            state.variantValue,
          )
        : mapStorageRowToModelFields(contract, namespaceId, modelName, row);
      return { raw: row, mapped };
    });

    const bindings: IncludedColumnBindings = new WeakMap();
    for (const parent of parentRows) {
      for (const include of state.includes) {
        parent.mapped[include.relationName] = await decodeIncludePayload(
          contract,
          context,
          include,
          parent.raw[include.alias],
          bindings,
        );
      }
    }

    for (const row of parentRows) {
      yield blindCast<
        Row,
        'collection row generic is supplied by the caller and matched to the selected model shape'
      >(row.mapped);
    }
  };

  return new AsyncIterableResult(generator());
}

/**
 * Reload the rows a mutation just wrote (create / createAll / update /
 * updateAll / upsert) through the read-path dispatch, so `.include()`
 * relations resolve via the exact same correlated-subquery builder,
 * decoding, and polymorphism mapping a read query uses — there is no
 * parallel mutation read-back implementation.
 *
 * The mutation returns only its identity columns (PK / unique); this
 * re-selects those rows with the caller's projection + includes, keyed
 * by `identity IN (...)`. One round-trip regardless of row count or
 * include depth. The read-back observes the just-written rows because
 * it runs on the same runtime — and therefore the same transaction —
 * the mutation ran on.
 *
 * Delete read-back does NOT come through here: a parent-anchored
 * include query can't observe an already-deleted row, so delete reads
 * its snapshot before issuing the DELETE (see `collection.ts`).
 */
/**
 * Decode a single-query include payload from a parent row's raw cell
 * into the model-shaped value that downstream consumers see. Recurses
 * through `include.nested.includes` so depth-2+ trees — emitted by the
 * recursive correlated-subquery builder — are decoded symmetrically.
 *
 * The shape produced by the SQL side is one JSON column per top-level
 * include; values nested inside that JSON are already-parsed JS values
 * after the outer `JSON.parse`, so `parseIncludedRows` recognises both
 * the string (top-level) and array (nested) forms.
 *
 * Scalar leaves arrive wrapped in a `{ value: <primitive> }` JSON
 * envelope (see `buildIncludeChildScalarSelect`); the branch below
 * unwraps that envelope and passes the value straight through. The empty-relation value reads off
 * the operation's declared row via `emptyAggregateResult`: `null` where the row is nullable,
 * otherwise the row's declared empty value (so `count()` is `0`).
 *
 * Combine descriptors arrive as a JSON object keyed by branch name;
 * each branch is dispatched to the row or scalar decoder per its
 * declared shape (see `decodeCombineIncludePayload`).
 */
async function decodeIncludePayload(
  contract: Contract<SqlStorage>,
  context: CodecExecutionContext,
  include: IncludeExpr,
  raw: unknown,
  bindings: IncludedColumnBindings,
): Promise<unknown> {
  if (include.scalar) {
    return decodeScalarIncludePayload(contract, context, include, include.scalar, raw);
  }
  if (include.combine) {
    return decodeCombineIncludePayload(contract, context, include, include.combine, raw, bindings);
  }
  const rawChildren = parseIncludedRows(include, raw, true);
  const polyInfo = resolvePolymorphismInfo(
    contract,
    include.relatedNamespaceId,
    include.relatedModelName,
  );
  const mapChildRow = polyInfo
    ? (childRow: Record<string, unknown>) =>
        mapPolymorphicRow(
          contract,
          include.relatedNamespaceId,
          include.relatedModelName,
          polyInfo,
          include.nested.tables,
          childRow,
          include.nested.variantValue,
        )
    : createStorageRowMapper(contract, include.relatedNamespaceId, include.relatedModelName);
  let columns = bindings.get(include);
  if (!columns) {
    columns = new Map();
    bindings.set(include, columns);
  }
  const columnBindings = columns;
  return consumeRowInclude(
    rawChildren,
    mapChildRow,
    (key) => {
      let binding = columnBindings.get(key);
      if (binding === undefined) {
        binding = resolveIncludedColumnBinding(contract, context, include, key);
        columnBindings.set(key, binding);
      }
      return binding;
    },
    include.nested.includes.map((nested) => ({
      name: nested.relationName,
      alias: nested.alias,
      consume: (value: unknown) => decodeIncludePayload(contract, context, nested, value, bindings),
    })),
    isToOneCardinality(include.cardinality),
  );
}

type StorageRowMapper = (row: Record<string, unknown>) => Record<string, unknown>;
interface IncludeConsumer {
  /** The relation's name, which the value has in the caller's row. */
  readonly name: string;
  /** The value's name in the storage row. */
  readonly alias: string;
  readonly consume: (raw: unknown) => unknown;
  readonly needsSnapshot?: () => boolean;
}

async function consumeRowInclude(
  rawChildren: readonly Record<string, unknown>[],
  mapChildRow: StorageRowMapper,
  bindingFor: (key: string) => IncludedColumnBinding | null,
  nested: readonly IncludeConsumer[],
  toOne: boolean,
): Promise<Record<string, unknown>[] | Record<string, unknown> | null> {
  const mappedChildren: Record<string, unknown>[] = [];
  for (const childRow of rawChildren) {
    const decodedChildRow = await decodeIncludedStorageRow(childRow, bindingFor);
    const mapped = mapChildRow(decodedChildRow);
    // Source each nested-include payload from the RAW child row: it always
    // carries the payload under the include's alias. `mapChildRow` may be the
    // polymorphic mapper, which keeps only variant model-field columns and so
    // drops that alias — reading from `mapped` would lose it.
    for (const child of nested) {
      mapped[child.name] = await child.consume(decodedChildRow[child.alias]);
    }
    mappedChildren.push(mapped);
  }
  return toOne ? (mappedChildren[0] ?? null) : mappedChildren;
}

/** How a decoded value is named when its decode fails. */
interface DecodedValueRef {
  readonly table: string;
  readonly column: string;
}

interface IncludedColumnRef extends DecodedValueRef {
  readonly namespaceId: string;
  readonly storageColumn: StorageColumn;
}

interface IncludedColumnBinding {
  readonly ref: IncludedColumnRef;
  readonly codec: Codec;
  readonly codecId: string;
  readonly ctx: SqlCodecCallContext;
}

type IncludedColumnBindings = WeakMap<IncludeExpr, Map<string, IncludedColumnBinding | null>>;

async function decodeIncludedStorageRow(
  row: Record<string, unknown>,
  bindingFor: (key: string) => IncludedColumnBinding | null,
): Promise<Record<string, unknown>> {
  const decoded: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (value === null || value === undefined) {
      decoded[key] = value;
      continue;
    }

    const binding = bindingFor(key);
    const read = binding ? decodeIncludedColumnValue(binding, value) : value;
    decoded[key] = binding && isThenable(read) ? await read : read;
  }
  return decoded;
}

function resolveIncludedColumnBinding(
  contract: Contract<SqlStorage>,
  context: CodecExecutionContext,
  include: IncludeExpr,
  key: string,
): IncludedColumnBinding | null {
  const ref = resolveIncludedColumnRef(contract, include, key);
  if (!ref) return null;
  const codec = context.contractCodecs.forColumn(ref.namespaceId, ref.table, ref.column);
  if (!codec) return null;
  const codecRef = context.codecDescriptors.codecRefForColumn(
    ref.namespaceId,
    ref.table,
    ref.column,
  );
  return {
    ref,
    codec,
    codecId: codecRef?.codecId ?? ref.storageColumn.codecId,
    ctx: { column: { table: ref.table, name: ref.column } },
  };
}

function resolveIncludedColumnRef(
  contract: Contract<SqlStorage>,
  include: IncludeExpr,
  key: string,
): IncludedColumnRef | undefined {
  const baseColumn = resolveColumn(
    contract,
    include.relatedNamespaceId,
    include.relatedTableName,
    key,
  );
  if (baseColumn) {
    return {
      namespaceId: include.relatedNamespaceId,
      table: include.relatedTableName,
      column: key,
      storageColumn: baseColumn,
    };
  }

  const polyInfo = resolvePolymorphismInfo(
    contract,
    include.relatedNamespaceId,
    include.relatedModelName,
  );
  if (!polyInfo) {
    return undefined;
  }

  for (const variant of polyInfo.mtiVariants) {
    const variantTable = requireVariantTable(include.nested.tables, variant.value);
    const prefix = variantColumnLabelPrefix(variantTable);
    if (!key.startsWith(prefix)) {
      continue;
    }

    const column = key.slice(prefix.length);
    const { namespaceId, tableName } = variantTable.storage;
    const variantColumn = resolveColumn(contract, namespaceId, tableName, column);
    if (variantColumn) {
      return { namespaceId, table: tableName, column, storageColumn: variantColumn };
    }
  }

  return undefined;
}

/** The value, or a promise of it when the column is a list or its codec has to wait. */
function decodeIncludedColumnValue(binding: IncludedColumnBinding, value: unknown): unknown {
  return binding.ref.storageColumn.many === false
    ? decodeIncludedJsonValue(binding, value)
    : decodeIncludedList(binding, value);
}

async function decodeIncludedList(
  binding: IncludedColumnBinding,
  value: unknown,
): Promise<readonly unknown[]> {
  if (!Array.isArray(value)) {
    wrapIncludedDecodeFailure(
      new TypeError(`expected an array from the driver for many-typed column, got ${typeof value}`),
      binding.ref,
      binding.codecId,
    );
  }

  const decoded: unknown[] = [];
  for (const element of value) {
    if (element === null || element === undefined) {
      decoded.push(null);
      continue;
    }
    decoded.push(await decodeIncludedJsonValue(binding, element));
  }
  return decoded;
}

interface IncludedValueBinding {
  readonly ref: DecodedValueRef;
  readonly codecId: string;
  readonly codec: Codec;
  readonly ctx: SqlCodecCallContext;
}

/**
 * Reads a value the database put into JSON as its codec reads a row's value, with the call context an ordinary row's cell gets; the result is a promise only when the codec has to wait or the value is itself a promise. `ref` names the value for a decode failure; an aggregate names its relation where a column would name itself.
 */
function decodeIncludedJsonValue(binding: IncludedValueBinding, value: unknown): unknown {
  const { codec, ctx } = binding;
  if (!readsDirectly(codec) || isThenable(value)) return decodeWaitingJsonValue(binding, value);
  try {
    return codec.fromWireSync(value, ctx);
  } catch (error) {
    includedDecodeFailure(error, binding);
  }
}

async function decodeWaitingJsonValue(
  binding: IncludedValueBinding,
  value: unknown,
): Promise<unknown> {
  try {
    return await binding.codec.fromWire(value, binding.ctx);
  } catch (error) {
    includedDecodeFailure(error, binding);
  }
}

function includedDecodeFailure(error: unknown, { ref, codecId }: IncludedValueBinding): never {
  if (isRuntimeError(error)) throw error;
  wrapIncludedDecodeFailure(error, ref, codecId);
}

function wrapIncludedDecodeFailure(error: unknown, ref: DecodedValueRef, codecId: string): never {
  if (isInvariantError(error)) throw error;
  const message = error instanceof Error ? error.message : String(error);
  const wrapped = runtimeError(
    'RUNTIME.DECODE_FAILED',
    `Failed to decode column ${ref.table}.${ref.column} with codec '${codecId}': ${message}`,
    {
      table: ref.table,
      column: ref.column,
      codec: codecId,
    },
  );
  wrapped.cause = error;
  throw wrapped;
}

/**
 * Decode the combine payload produced by `buildIncludeChildCombineSelect`.
 *
 * The raw value is a JSON object (already parsed by the SQL layer when
 * top-level, or already a JS object when nested) whose keys are branch
 * names. Each branch value is decoded per its declared kind:
 *  - row branch -> recurse via `decodeIncludePayload` with a synthetic
 *    IncludeExpr carrying the branch's state in `nested`. This walks
 *    nested row-level includes the same way a plain row include would.
 *  - scalar branch -> unwrap the `{value: ...}` envelope via the
 *    standalone scalar decoder.
 *
 * On a parent with zero matching child rows the correlated subquery
 * still produces one row (aggregates collapse the empty input to a
 * single row), so the combine envelope here is always present in the
 * read path. Mutation read-back goes through the same read dispatch,
 * so a missing or non-object envelope here is always a planner/decoder
 * bug — `parseCombineEnvelope` throws loudly rather than papering over
 * it with an empty shape.
 */
async function decodeCombineIncludePayload(
  contract: Contract<SqlStorage>,
  context: CodecExecutionContext,
  include: IncludeExpr,
  branches: Readonly<Record<string, IncludeCombineBranch>>,
  raw: unknown,
  bindings: IncludedColumnBindings,
): Promise<Record<string, unknown>> {
  const parsed = parseCombineEnvelope(include, raw);
  const result: Record<string, unknown> = {};
  for (const [branchName, branch] of combineBranchEntries(branches)) {
    const branchRaw = parsed[branchName];
    if (branch.kind === 'rows') {
      const syntheticInclude: IncludeExpr = {
        ...include,
        nested: branch.state,
        scalar: undefined,
        combine: undefined,
      };
      result[branchName] = await decodeIncludePayload(
        contract,
        context,
        syntheticInclude,
        branchRaw,
        bindings,
      );
    } else {
      result[branchName] = await decodeScalarIncludePayload(
        contract,
        context,
        include,
        branch.selector,
        branchRaw,
      );
    }
  }
  return result;
}

function parseCombineEnvelope(include: IncludeExpr, raw: unknown): Record<string, unknown> {
  if (raw === null || raw === undefined) {
    throw new InvariantError(
      `combine() envelope for include "${include.relationName}" is missing (got ${raw === null ? 'null' : 'undefined'}); the correlated subquery should always produce a JSON object — this indicates a planner or decoder bug.`,
    );
  }
  const parsed = parseIncludePayload(raw);
  if (!isRecord(parsed)) {
    throw new InvariantError(
      `combine() envelope for include "${include.relationName}" has unexpected shape (expected object, got ${describeEnvelopeShape(parsed)}); this indicates a planner or decoder bug.`,
    );
  }
  return parsed;
}

function describeEnvelopeShape(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/**
 * Pull the primitive scalar value out of the JSON envelope emitted by
 * the correlated scalar builder.
 *
 * Contract: the envelope is always either
 *   - a `{ value: <primitive> }` JSON object (the SQL path), or
 *   - `null` / `undefined` (no row reached the decoder), answered with `emptyAggregateResult`.
 *
 * Any other shape — array, primitive, string that JSON-parses to
 * non-object — indicates a planner / decoder bug, so we throw
 * loudly naming the include relation rather than soft-handling.
 * Mirrors `parseCombineEnvelope`'s strict shape gate.
 *
 * The value passes through its own codec — the one the planner projected it
 * under — because it arrived inside a JSON document, where a count past 2^53
 * would otherwise have been read as a rounded number. Resolution mirrors
 * planning — the same registry, operation, and column — so the empty-relation
 * answer derives from the operation's declared row: NULL where the row is
 * nullable, else the value that row declares. The outer `raw === null` fallback is
 * defensive cover for an empty parent set; in single-query dispatch the
 * correlated subquery always produces a row, so the inner envelope's `value`
 * is always set by SQL.
 */
function decodeScalarIncludePayload(
  contract: Contract<SqlStorage>,
  context: CodecExecutionContext,
  include: IncludeExpr,
  scalar: IncludeScalar<unknown>,
  raw: unknown,
): Promise<unknown> {
  const { resolved, codec } = resolveScalarIncludeMetadata(contract, context, scalar);
  return consumeScalarInclude(include, resolved, codec, raw);
}

function resolveScalarIncludeMetadata(
  contract: Contract<SqlStorage>,
  context: CodecExecutionContext,
  scalar: IncludeScalar<unknown>,
): { resolved: ReturnType<typeof resolveAggregate>; codec: Codec } {
  const resolved = resolveAggregate({
    aggregates: context.aggregateDescriptors,
    contract,
    ...storageOfColumn(scalar.state.tables, scalar.column),
    fn: scalar.fn,
    column: scalar.column?.column,
  });
  return { resolved, codec: context.contractCodecs.forCodecRef(resolved.codec) };
}

async function consumeScalarInclude(
  include: IncludeExpr,
  resolved: ReturnType<typeof resolveAggregate>,
  codec: Codec,
  raw: unknown,
): Promise<unknown> {
  if (raw === null || raw === undefined) {
    return emptyAggregateResult(resolved, codec);
  }
  const parsed = parseIncludePayload(raw);
  if (!isRecord(parsed)) {
    throw new InvariantError(
      `scalar() envelope for include "${include.relationName}" has unexpected shape (expected object, got ${describeEnvelopeShape(parsed)}); this indicates a planner or decoder bug.`,
    );
  }

  const value = parsed['value'];
  if (value === null || value === undefined) return emptyAggregateResult(resolved, codec);

  return decodeIncludedJsonValue(
    {
      ref: { table: include.relatedTableName, column: include.relationName },
      codecId: resolved.codec.codecId,
      codec,
      ctx: {},
    },
    value,
  );
}

function parseIncludedRows(
  include: IncludeExpr,
  value: unknown,
  copy: boolean,
): Record<string, unknown>[] {
  if (value === null || value === undefined) {
    return [];
  }

  const parsed = parseIncludePayload(value);
  if (!Array.isArray(parsed)) {
    return [];
  }

  const rows: Record<string, unknown>[] = new Array(parsed.length);
  for (let i = 0; i < parsed.length; i++) {
    const item = parsed[i];
    if (!isRecord(item)) {
      throw new InvariantError(
        `Include row envelope for relation "${include.relationName}" has unexpected shape (expected object, got ${describeEnvelopeShape(item)}); this indicates a planner or decoder bug.`,
      );
    }
    rows[i] = copy ? { ...item } : item;
  }

  return rows;
}

function parseIncludePayload(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value;
  }

  try {
    return JSON.parse(value);
  } catch {
    return [];
  }
}
