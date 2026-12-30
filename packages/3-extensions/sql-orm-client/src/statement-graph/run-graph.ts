import type { Contract } from '@internal/contract/types';
import { AsyncIterableResult } from '@internal/framework-components/runtime';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { SqlStatementStats, SqlTransactionOptions } from '@internal/sql-relational-core/ast';
import type { RuntimeScope } from '@internal/sql-relational-core/types';
import { blindCast } from '@internal/utils/casts';
import { InvariantError } from '@internal/utils/invariant-error';
import { getColumnsReadOnTable } from '../collection-contract';
import {
  consumeCollectionRows,
  consumeRowsWithAttachedIncludes,
  type DescribeCollectionRowsOptions,
} from '../collection-dispatch';
import { mapResultRows, rowsOnFirstRead, stripHiddenMappedFields } from '../collection-runtime';
import { loadsIncludesPerRelation } from '../include-strategy';
import { projectTableColumns } from '../mutation-statements';
import { buildOrmQueryPlan, deriveParamsFromAst } from '../query-plan-meta';
import { queryPlanRows } from '../query-plan-rows';
import { storageTableForContract } from '../storage-resolution';
import type { CallContext } from '../types';
import type { Edge, NodeId, StorageRow } from './edge';
import type { Entry, Graph } from './graph';
import { hiddenColumnsOf } from './include-nodes';
import type { Insert } from './insert';
import type { Executed, OutputsOf, Run, Slots, StatementAst } from './node';
import { rowsResult } from './run-statement';
import { StatementNode } from './statement-node';
import type { Update } from './update';
import { WrittenRowCheck } from './written-row-check';

type Context = CallContext<Contract<SqlStorage>>;
type Collected = readonly (readonly StorageRow[] | SqlStatementStats)[];

interface Outcome<Row> {
  readonly rows: readonly Row[];
  readonly count: number;
}

/** The key by which a driver is asked to send the `BEGIN` together with the first statement. A driver that does not know it sends the `BEGIN` by itself. It is a registered symbol, so that packages share it without exporting it, also when one is installed twice. */
const beginWithFirstStatementKey = Symbol.for('@prisma/begin-with-first-statement');

function requestingBeginWithFirstStatement(
  options: SqlTransactionOptions | undefined,
): SqlTransactionOptions {
  const requesting: SqlTransactionOptions & { [beginWithFirstStatementKey]?: true } = {
    ...options,
  };
  requesting[beginWithFirstStatementKey] = true;
  return requesting;
}

export function queryGraph<Row>(
  graph: Graph,
  ctx: Context,
  callerRows: DescribeCollectionRowsOptions,
): AsyncIterableResult<Row> {
  graph.removeUnreadFinds();
  returnCallerColumns(graph, callerRows);
  const entries = graph.entriesWithoutAddingStates();
  const statementEntry = entryOfOnlyStatement(entries);
  if (statementEntry === undefined || statementEntry.id !== graph.result) {
    return new AsyncIterableResult(rowsOfAllNodes<Row>(graph, ctx, callerRows));
  }
  const checkedRows = () => {
    checkNodes(graph, entries, ctx);
    return rowStream(
      statementEntry.node.execute(outputsOf(statementEntry, []), runOn(ctx, ctx.runtime)),
    );
  };
  const storageRows = new AsyncIterableResult(rowsOnFirstRead(checkedRows));
  return shapeRows<Row>(graph, statementEntry.id, storageRows, callerRows);
}

async function* rowsOfAllNodes<Row>(
  graph: Graph,
  ctx: Context,
  callerRows: DescribeCollectionRowsOptions,
): AsyncGenerator<Row, void, unknown> {
  const outcome = await runAllNodes<Row>(graph, ctx, callerRows);
  yield* outcome.rows;
}

export async function executeGraph(graph: Graph, ctx: Context): Promise<SqlStatementStats> {
  graph.removeUnreadFinds();
  const outcome = await runAllNodes(graph, ctx, undefined);
  return { affectedRows: outcome.count };
}

function returnCallerColumns(graph: Graph, callerRows: DescribeCollectionRowsOptions): void {
  const { result } = graph;
  const node = result === undefined ? undefined : graph.nodeAt(result);
  if (result === undefined || !(node instanceof StatementNode)) {
    return;
  }
  const { context, modelName, state } = callerRows;
  const { contract } = context;
  const { root } = state.tables;
  const { namespaceId, tableName } = root.storage;
  const rootColumns = storageTableForContract(contract, namespaceId, tableName).columns;
  const columns =
    state.selectedFields?.filter((column) => Object.hasOwn(rootColumns, column)) ??
    getColumnsReadOnTable(contract, namespaceId, modelName, tableName);
  const returned = new Set(node.returns.map(({ alias }) => alias));
  const missing = columns.filter((column) => !returned.has(column));
  if (missing.length > 0) {
    graph.replace(result, node.withReturning(projectTableColumns(contract, root, missing)));
  }
}

async function runAllNodes<Row>(
  graph: Graph,
  ctx: Context,
  callerRows: DescribeCollectionRowsOptions | undefined,
): Promise<Outcome<Row>> {
  const entries = graph.entriesWithoutAddingStates();
  checkNodes(graph, entries, ctx);
  const { runtime } = ctx;
  const check = entries.find(({ node }) => node instanceof WrittenRowCheck)?.node;
  if (check instanceof WrittenRowCheck && runtime.transaction === undefined) {
    throw check.refusals.noTransaction();
  }
  if (statementCount(entries) > 1 && graph.writesAnyTable && runtime.transaction !== undefined) {
    return runtime.transaction(
      (tx) => runNodesInOrder<Row>(graph, entries, ctx, tx, callerRows),
      runtime.inTransaction?.() === true
        ? undefined
        : requestingBeginWithFirstStatement(ctx.implicitTransactionOptions),
    );
  }
  return runNodesInOrder<Row>(graph, entries, ctx, runtime, callerRows);
}

async function runNodesInOrder<Row>(
  graph: Graph,
  entries: readonly Entry[],
  ctx: Context,
  scope: RuntimeScope,
  callerRows: DescribeCollectionRowsOptions | undefined,
): Promise<Outcome<Row>> {
  const run = runOn(ctx, scope);
  const collected: (readonly StorageRow[] | SqlStatementStats)[] = [];
  let rows: readonly Row[] = [];
  let count = 0;
  const [first] = entries;
  const { statesBefore, statesAfter } = first?.statesLeftOut
    ? graph.countStatesLeftOut(first)
    : { statesBefore: 0, statesAfter: 0 };

  // Running a `State` node does nothing, but awaiting it lets other calls run for some turns of the microtask queue. Each await of `rowsResult([])`, before and after the write, stands for one that was left out. Without them the write would be sent before the statements of calls that started earlier, for example in one Promise.all, and it would end sooner than they do.
  for (let state = 0; state < statesBefore; state++) await rowsResult([]);
  for (const entry of entries) {
    const { id, node } = entry;
    const executed = await node.execute(outputsOf(entry, collected), run);
    collected[id] = executed;
    if (id !== graph.result) {
      continue;
    }
    const storageRows = rowsOf(executed);
    count = Array.isArray(executed) ? storageRows.length : executed.affectedRows;
    if (callerRows !== undefined) {
      rows = await shapeRows<Row>(graph, id, rowsResult(storageRows), callerRows).toArray();
    }
  }
  for (let state = 0; state < statesAfter; state++) await rowsResult([]);

  return { rows, count };
}

/** What a write receives when its `State` nodes were left out: it has no edges, so each of its slots is `null`. One object for all of them is cheaper than making it each time. */
const nullForEverySlot: {
  readonly [Name in keyof (Insert['slots'] & Update['slots'])]: null;
} = Object.freeze({ payload: null, filter: null, link: null, state: null, requires: null });

function outputsOf({ inputs, statesLeftOut }: Entry, collected: Collected): OutputsOf<Slots> {
  if (statesLeftOut) return nullForEverySlot;
  const outputs: Record<string, OutputsOf<Slots>[string]> = {};
  const outputOf = (edge: Edge<unknown>) =>
    rowsOf(collected[edge.from]).map((row) => edge.output(row));
  for (const [name, slot] of Object.entries(inputs)) {
    if (!Array.isArray(slot)) {
      outputs[name] = outputOf(slot);
    } else {
      outputs[name] = slot.length === 0 ? null : slot.map(outputOf);
    }
  }
  return outputs;
}

function checkNodes(graph: Graph, entries: readonly Entry[], ctx: Context): void {
  for (const { id, node } of entries) {
    node.checkIfCanRun(graph, id, ctx.context);
  }
}

function runOn(ctx: Context, scope: RuntimeScope): Run {
  const { context } = ctx;
  const planOf = (ast: StatementAst) =>
    buildOrmQueryPlan<StorageRow>(context.contract, ast, deriveParamsFromAst(ast).params);
  return {
    context,
    query: (ast) => queryPlanRows(scope, planOf(ast)),
    execute: (ast) => scope.execute(planOf(ast)),
  };
}

function shapeRows<Row>(
  graph: Graph,
  id: NodeId,
  storageRows: AsyncIterableResult<StorageRow>,
  callerRows: DescribeCollectionRowsOptions,
): AsyncIterableResult<Row> {
  const { context, namespaceId, modelName, state } = callerRows;
  const { contract } = context;
  const read = rowsReadAt(graph, id);
  if (loadsIncludesPerRelation(contract, state.includes)) {
    return consumeRowsWithAttachedIncludes<Row>(
      callerRows,
      storageRows,
      hiddenColumnsOf(graph, read, state),
    );
  }
  const { tableName } = state.tables.root.storage;
  const selected =
    state.selectedFields ?? getColumnsReadOnTable(contract, namespaceId, modelName, tableName);
  const hiddenColumns = graph
    .columnsReadFrom(read)
    .map((column) => column.alias)
    .filter((column) => !selected.includes(column));

  return mapResultRows(consumeCollectionRows<StorageRow>(callerRows, storageRows), (row) => {
    stripHiddenMappedFields(contract, namespaceId, modelName, row, hiddenColumns);
    return blindCast<Row, 'the row the read code shaped is the row the caller selected'>(row);
  });
}

/** The node whose rows reach `id`: followed through every node that passes on the rows of one input. */
function rowsReadAt(graph: Graph, id: NodeId): NodeId {
  const slot = graph.nodeAt(id)?.passesRowsOf;
  if (slot === undefined) {
    return id;
  }
  const [edge, ...others] = [graph.inputsOf(id)[slot] ?? []].flat();
  if (edge === undefined || others.length > 0) {
    throw new InvariantError(
      `node ${id} passes on the rows of slot "${slot}", which holds no single edge`,
    );
  }
  return rowsReadAt(graph, edge.from);
}

/** The entry that sends a statement, when all entries together send exactly one. */
function entryOfOnlyStatement(entries: readonly Entry[]): Entry | undefined {
  return statementCount(entries) === 1
    ? entries.find(({ node }) => node instanceof StatementNode && node.statements.length === 1)
    : undefined;
}

function statementCount(entries: readonly Entry[]): number {
  return entries.reduce(
    (count, { node }) => count + (node instanceof StatementNode ? node.statements.length : 0),
    0,
  );
}

function rowsOf(
  executed: readonly StorageRow[] | SqlStatementStats | undefined,
): readonly StorageRow[] {
  return Array.isArray(executed) ? executed : [];
}

function rowStream(executed: Executed): AsyncIterableResult<StorageRow> {
  return executed instanceof AsyncIterableResult
    ? executed
    : new AsyncIterableResult(rowsWithoutColumns(executed));
}

/** A row without columns for each row a write without `RETURNING` wrote, once the write has finished. */
async function* rowsWithoutColumns(
  written: Promise<SqlStatementStats>,
): AsyncGenerator<StorageRow, void, unknown> {
  const { affectedRows } = await written;
  for (let row = 0; row < affectedRows; row++) yield {};
}
