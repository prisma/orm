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
import type { Graph } from './graph';
import { hiddenColumnsOf } from './include-nodes';
import type { Executed, Node, OutputsOf, Run, Slots, StatementAst } from './node';
import { rowsResult } from './run-statement';
import { StatementNode } from './statement-node';
import { WrittenRowCheck } from './written-row-check';

type Context = CallContext<Contract<SqlStorage>>;
type Collected = readonly (readonly StorageRow[] | SqlStatementStats)[];

interface Outcome<Row> {
  readonly rows: readonly Row[];
  readonly count: number;
}

/** The key by which a driver is asked to send the `BEGIN` together with the first statement. A driver that does not know it sends the `BEGIN` by itself. It is a registered symbol, so that packages share it without exporting it, also when one is installed twice. */
const beginWithFirstStatement = Symbol.for('@prisma/begin-with-first-statement');

/** The same options, with the request to send the `BEGIN` together with the first statement. */
function requestingBeginWithFirstStatement(
  options: SqlTransactionOptions | undefined,
): SqlTransactionOptions {
  const requesting: SqlTransactionOptions & { [beginWithFirstStatement]?: true } = { ...options };
  requesting[beginWithFirstStatement] = true;
  return requesting;
}

export function queryGraph<Row>(
  graph: Graph,
  ctx: Context,
  callerRows: DescribeCollectionRowsOptions,
): AsyncIterableResult<Row> {
  graph.removeUnreadFinds();
  returnCallerColumns(graph, callerRows);
  const [only] = statementNodes(graph);
  if (only !== undefined && statementCount(graph) === 1 && only[0] === graph.result) {
    const [id, node] = only;
    const run = runOn(ctx, ctx.runtime);
    const storageRows = afterChecks(graph, ctx, () =>
      rowStream(node.execute(outputsOf(graph.inputsOf(id), []), run)),
    );
    return shapeRows<Row>(graph, id, storageRows, callerRows);
  }
  return new AsyncIterableResult(rowsOfAllNodes<Row>(graph, ctx, callerRows));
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
  checkNodes(graph, ctx);
  const { runtime } = ctx;
  const check = graph.nodes().find(([, node]) => node instanceof WrittenRowCheck)?.[1];
  if (check instanceof WrittenRowCheck && runtime.transaction === undefined) {
    throw check.refusals.noTransaction();
  }
  if (statementCount(graph) > 1 && graph.writesAnyTable && runtime.transaction !== undefined) {
    return runtime.transaction(
      (tx) => runNodesInOrder<Row>(graph, ctx, tx, callerRows),
      runtime.inTransaction?.() === true
        ? undefined
        : requestingBeginWithFirstStatement(ctx.implicitTransactionOptions),
    );
  }
  return runNodesInOrder<Row>(graph, ctx, runtime, callerRows);
}

async function runNodesInOrder<Row>(
  graph: Graph,
  ctx: Context,
  scope: RuntimeScope,
  callerRows: DescribeCollectionRowsOptions | undefined,
): Promise<Outcome<Row>> {
  const run = runOn(ctx, scope);
  const collected: (readonly StorageRow[] | SqlStatementStats)[] = [];
  let rows: readonly Row[] = [];
  let count = 0;

  for (const { id, node, inputs } of graph.entries()) {
    const executed = await node.execute(outputsOf(inputs, collected), run);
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

  return { rows, count };
}

function outputsOf(inputs: Slots, collected: Collected): OutputsOf<Slots> {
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

function checkNodes(graph: Graph, ctx: Context): void {
  for (const [id, node] of graph.nodes()) {
    node.checkIfCanRun(graph, id, ctx.context);
  }
}

function afterChecks(
  graph: Graph,
  ctx: Context,
  rows: () => AsyncIterableResult<StorageRow>,
): AsyncIterableResult<StorageRow> {
  const checkedRows = () => {
    checkNodes(graph, ctx);
    return rows();
  };
  return new AsyncIterableResult(rowsOnFirstRead(checkedRows));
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

function statementNodes(graph: Graph): readonly (readonly [NodeId, Node])[] {
  return graph.nodes().filter(([, node]) => node instanceof StatementNode);
}

function statementCount(graph: Graph): number {
  return graph
    .nodes()
    .reduce(
      (count, [, node]) => count + (node instanceof StatementNode ? node.statements.length : 0),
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
