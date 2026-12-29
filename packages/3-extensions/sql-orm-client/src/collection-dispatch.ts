/**
 * Collection row dispatch.
 *
 * Top-level per-row decoding is performed upstream in `sql-runtime`, whose
 * `StatementRows` awaits a row only when one of its codecs has to wait. Include aggregate aliases arrive as parsed JSON payloads, so this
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
  type AsyncIterableResult,
  isRuntimeError,
  mapRows,
  rowsOnFirstRead,
  runtimeError,
} from '@internal/framework-components/runtime';
import type { SqlStorage, StorageColumn } from '@internal/sql-contract/types';
import type { Codec, SqlCodecCallContext } from '@internal/sql-relational-core/ast';
import { queryNamed, readsDirectly } from '@internal/sql-relational-core/family-wiring';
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
  createPolymorphicRowMapper,
  createStorageRowMapper,
  type RowEnvelope,
  rowsReadBy,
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
  const mapRow = rowMapperOf(contract, state, namespaceId, modelName);
  return mapRows(rows, (row) =>
    blindCast<
      Row,
      'collection row generic is supplied by the caller and matched to the selected model shape'
    >(mapRow(row)),
  );
}

function rowMapperOf(
  contract: Contract<SqlStorage>,
  state: CollectionState,
  namespaceId: string,
  modelName: string,
): StorageRowMapper {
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
  return rowsOnFirstRead(
    (shape: RowShaper) =>
      mapRows(rows, (row) =>
        blindCast<Row, 'collection row generic matches the selected model shape'>(shape(row)),
      ),
    { open: () => attachedIncludeRowShaper(context, namespaceId, modelName, state, hidden) },
  );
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
  const resolved = deferResolution(() => rowMapperOf(contract, state, namespaceId, modelName));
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
    return (rows) => mapRows(rows, (row) => castRow(mapRow(row)));
  }
  return (rows) => rowsReadBy(() => preparedRowsWithIncludes(rows, mapRow, includes, castRow));
}

async function preparedRowsWithIncludes<Row>(
  rows: AsyncIterableResult<Record<string, unknown>>,
  mapRow: RowShaper,
  includes: readonly IncludeConsumer[],
  castRow: (row: Record<string, unknown>) => Row,
): Promise<readonly Row[]> {
  const parents = (await rows.toArray()).map((raw) => ({ raw, mapped: mapRow(raw) }));
  for (const parent of parents) {
    for (const include of includes) {
      parent.mapped[include.name] = await include.consume(parent.raw[include.alias]);
    }
  }
  return parents.map((parent) => castRow(parent.mapped));
}

function createPreparedIncludeConsumer(
  context: CodecExecutionContext,
  include: IncludeExpr,
): IncludeConsumer {
  const { contract } = context;
  const { alias, relationName: name } = include;
  if (include.scalar) {
    return { name, alias, consume: createPreparedScalarConsumer(context, include, include.scalar) };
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
  return {
    name,
    alias,
    consume: async (raw) => {
      const rows = parseIncludedRows(include, raw);
      if (rows.length === 0) return toOne ? null : [];
      const decoder = fused();
      if (!decoder || !rows.every(decoder.matches)) {
        return consumeRowInclude(rows, { mapRow, bindingFor, nested, toOne });
      }
      const mapped: Record<string, unknown>[] = [];
      for (const row of rows) {
        const result = await decoder.decode(row);
        for (const child of nested) result[child.name] = await child.consume(row[child.alias]);
        mapped.push(result);
      }
      return toOne ? (mapped[0] ?? null) : mapped;
    },
  };
}

interface PreparedIncludedRowDecoder {
  readonly matches: (row: Record<string, unknown>) => boolean;
  readonly decode: (row: Record<string, unknown>) => Promise<Record<string, unknown>>;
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
  const operations = columns.map((key) => {
    const binding = deferResolution(() => bindingFor(key));
    return {
      key,
      field: fieldOfColumn(columnToField, model, key),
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
      return actual.length === keys.length && actual.every((key, index) => key === keys[index]);
    },
    async decode(row) {
      const result: Record<string, unknown> = {};
      for (const operation of operations) {
        const read = operation.decode(row[operation.key]);
        result[operation.field] = isThenable(read) ? await read : read;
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
  rows(scope: RuntimeScope): AsyncIterableResult<Row>;
}

export function describeCollectionQuery<Row>(
  options: DescribeCollectionRowsOptions,
): CollectionQuery<Row> {
  const { context, state, modelName, namespaceId } = options;
  if (state.includes.length === 0) {
    const query = describeExecutionRows<Row>(options);
    const { contract } = context;
    // The rows of a polymorphic model have fields that depend on the row.
    const names =
      resolvePolymorphismInfo(contract, namespaceId, modelName) === undefined
        ? getModelColumnFields(contract, namespaceId, modelName)
        : undefined;
    const rows = (scope: RuntimeScope): AsyncIterableResult<Row> => {
      const named = names && queryNamed(scope, query.plan, names);
      return named === undefined
        ? runQuery(scope, query)
        : blindCast<
            AsyncIterableResult<Row>,
            'collection row generic is supplied by the caller and matched to the selected model shape'
          >(named);
    };
    return { hashInput: planHashInput(() => query.plan), rows };
  }
  resolvePolymorphismInfo(context.contract, namespaceId, modelName);
  let compiled: Preparable<Record<string, unknown>, AsyncIterableResult<Row>> | undefined;
  const query = () => {
    compiled ??= describeExecutionRows<Row>(options);
    return compiled;
  };
  return {
    hashInput: planHashInput(() => query().plan),
    rows: (scope) => rowsOnFirstRead(() => runQuery(scope, query())),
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
  return rowsReadBy(() => rowsWithIncludes<Row>(context, state, namespaceId, modelName, rows));
}

async function rowsWithIncludes<Row>(
  context: CodecExecutionContext,
  state: CollectionState,
  namespaceId: string,
  modelName: string,
  rows: AsyncIterableResult<Record<string, unknown>>,
): Promise<readonly Row[]> {
  const { contract } = context;
  const parentRowsRaw = await rows.toArray();
  if (parentRowsRaw.length === 0) {
    return [];
  }

  const mapRow = rowMapperOf(contract, state, namespaceId, modelName);
  const parentRows: RowEnvelope[] = parentRowsRaw.map((raw) => ({ raw, mapped: mapRow(raw) }));

  const readers: IncludeReaders = new WeakMap();
  for (const parent of parentRows) {
    for (const include of state.includes) {
      const value = decodeIncludePayload(
        contract,
        context,
        include,
        parent.raw[include.alias],
        readers,
      );
      parent.mapped[include.relationName] = isThenable(value) ? await value : value;
    }
  }

  return parentRows.map((row) =>
    blindCast<
      Row,
      'collection row generic is supplied by the caller and matched to the selected model shape'
    >(row.mapped),
  );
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
 *
 * Returns a promise only when something in the payload has to wait.
 */
function decodeIncludePayload(
  contract: Contract<SqlStorage>,
  context: CodecExecutionContext,
  include: IncludeExpr,
  raw: unknown,
  readers: IncludeReaders,
): unknown {
  if (include.scalar) {
    return decodeScalarIncludePayload(contract, context, include, include.scalar, raw);
  }
  if (include.combine) {
    return decodeCombineIncludePayload(contract, context, include, include.combine, raw, readers);
  }
  const rawChildren = parseIncludedRows(include, raw);
  let reader = readers.get(include);
  if (!reader) {
    reader = createIncludeReader(contract, context, include, readers);
    readers.set(include, reader);
  }
  return consumeRowInclude(rawChildren, reader);
}

function createIncludeReader(
  contract: Contract<SqlStorage>,
  context: CodecExecutionContext,
  include: IncludeExpr,
  readers: IncludeReaders,
): IncludeReader {
  const { nested, relatedNamespaceId, relatedModelName } = include;
  const columns = new Map<string, IncludedColumnBinding | null>();
  return {
    mapRow: rowMapperOf(contract, nested, relatedNamespaceId, relatedModelName),
    bindingFor: (key) => {
      let binding = columns.get(key);
      if (binding === undefined) {
        binding = resolveIncludedColumnBinding(contract, context, include, key);
        columns.set(key, binding);
      }
      return binding;
    },
    nested: nested.includes.map((child) => ({
      name: child.relationName,
      alias: child.alias,
      consume: (value) => decodeIncludePayload(contract, context, child, value, readers),
    })),
    toOne: isToOneCardinality(include.cardinality),
  };
}

type StorageRowMapper = (row: Record<string, unknown>) => Record<string, unknown>;
interface IncludeConsumer {
  /** The relation's name, which the value has in the caller's row. */
  readonly name: string;
  /** The value's name in the storage row. */
  readonly alias: string;
  /** Returns a promise only when something in the value has to wait. */
  readonly consume: (raw: unknown) => unknown;
}

/** Calls `handle` for one item after the other. Only an item that returns a promise is waited for, so that items that need no waiting cost no promise. */
function inTurn<Item>(
  items: readonly Item[],
  handle: (item: Item) => PromiseLike<void> | undefined,
): Promise<void> | undefined {
  let handled = 0;
  for (const item of items) {
    const waiting = handle(item);
    handled++;
    if (waiting !== undefined) return restInTurn(items.slice(handled), handle, waiting);
  }
  return undefined;
}

async function restInTurn<Item>(
  rest: readonly Item[],
  handle: (item: Item) => PromiseLike<void> | undefined,
  before: PromiseLike<void>,
): Promise<void> {
  await before;
  for (const item of rest) await handle(item);
}

/** Sets `row[name]` to `value`, once it is there. */
function setValue(
  row: Record<string, unknown>,
  name: string,
  value: unknown,
): PromiseLike<void> | undefined {
  if (isThenable(value)) {
    // Not `value.then()`: a value that is no promise of ours may return nothing from it.
    return Promise.resolve(value).then((read) => {
      row[name] = read;
    });
  }
  row[name] = value;
  return undefined;
}

type IncludedRows = Record<string, unknown>[] | Record<string, unknown> | null;

/** The caller's value of an include that reads rows. A promise only when a value in them has to wait. */
function consumeRowInclude(
  rawChildren: readonly Record<string, unknown>[],
  { mapRow, bindingFor, nested, toOne }: IncludeReader,
): IncludedRows | Promise<IncludedRows> {
  const children: Record<string, unknown>[] = [];
  const add = (decoded: Record<string, unknown>): PromiseLike<void> | undefined => {
    const child = mapRow(decoded);
    children.push(child);
    // Source each nested-include payload from the RAW child row: it always
    // carries the payload under the include's alias. `mapRow` may be the
    // polymorphic mapper, which keeps only variant model-field columns and so
    // drops that alias — reading from `child` would lose it.
    return inTurn(nested, ({ name, alias, consume }) =>
      setValue(child, name, consume(decoded[alias])),
    );
  };
  const waiting = inTurn(rawChildren, (raw) => {
    const decoded: Record<string, unknown> = {};
    const row = decodeIncludedStorageRow(raw, bindingFor, decoded);
    return row === undefined ? add(decoded) : row.then(() => add(decoded));
  });
  const result = () => (toOne ? (children[0] ?? null) : children);
  return waiting === undefined ? result() : waiting.then(result);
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

/** What reading an include needs for every parent row, made for the first one. */
interface IncludeReader {
  readonly mapRow: StorageRowMapper;
  readonly bindingFor: (key: string) => IncludedColumnBinding | null;
  readonly nested: readonly IncludeConsumer[];
  readonly toOne: boolean;
}

type IncludeReaders = WeakMap<IncludeExpr, IncludeReader>;

/** Reads the values of `row` into `decoded`. */
function decodeIncludedStorageRow(
  row: Readonly<Record<string, unknown>>,
  bindingFor: (key: string) => IncludedColumnBinding | null,
  decoded: Record<string, unknown>,
): Promise<void> | undefined {
  return inTurn(Object.keys(row), (key) => {
    const value = row[key];
    const binding = value === null || value === undefined ? null : bindingFor(key);
    if (binding !== null) return setValue(decoded, key, decodeIncludedColumnValue(binding, value));
    decoded[key] = value;
    return undefined;
  });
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
  readers: IncludeReaders,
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
        readers,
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

function parseIncludedRows(include: IncludeExpr, value: unknown): Record<string, unknown>[] {
  if (value === null || value === undefined) {
    return [];
  }

  const parsed = parseIncludePayload(value);
  if (!Array.isArray(parsed)) {
    return [];
  }

  const rows: Record<string, unknown>[] = [];
  for (const item of parsed) {
    if (!isRecord(item)) {
      throw new InvariantError(
        `Include row envelope for relation "${include.relationName}" has unexpected shape (expected object, got ${describeEnvelopeShape(item)}); this indicates a planner or decoder bug.`,
      );
    }
    rows.push({ ...item });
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
