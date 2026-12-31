import { AsyncIterableResult } from '@internal/framework-components/runtime';
import type { ActivitySource } from '@internal/sql-runtime';
import { isToOneCardinality } from '../collection-contract';
import {
  type CollectionQuery,
  type DescribeCollectionRowsOptions,
  describeCollectionQuery,
} from '../collection-dispatch';
import { rowsOnFirstRead } from '../collection-runtime';
import { combineBranchEntries } from '../combine-branches';
import { loadsIncludesPerRelation } from '../include-strategy';
import { withJoinedOrderByCounts } from '../order-by-count';
import { buildOrmQueryPlan, deriveParamsFromAst } from '../query-plan-meta';
import { collectionSelectAst } from '../query-plan-select';
import type { CollectionState, IncludeExpr, IncludeScalar } from '../types';
import { Graph } from './graph';
import { addIncludeNodes } from './include-nodes';
import { type Builder, findRows } from './model-statements';
import { queryGraph } from './run-graph';
import { StatementNode } from './statement-node';

export function describeCollectionRead<Row>(
  options: DescribeCollectionRowsOptions,
): CollectionQuery<Row> {
  const { context, state } = options;
  return loadsIncludesPerRelation(context.contract, state.includes)
    ? describeGraphRead<Row>(options)
    : describeCollectionQuery<Row>(options);
}

export function describeGraphRead<Row>(
  options: DescribeCollectionRowsOptions,
): CollectionQuery<Row> {
  let graph: Graph | undefined;
  const graphOf = () => {
    graph ??= readGraph(options);
    return graph;
  };
  return {
    hashInput: async (source) => ({
      statements: await statementHashes(graphOf(), options.context, source),
      selection: options.state.selectedFields,
      includes: includeTree(options.state.includes),
    }),
    rows: (scope) => {
      const read = () =>
        queryGraph<Row>(graphOf(), { runtime: scope, context: options.context }, options);
      return new AsyncIterableResult(rowsOnFirstRead(read));
    },
  };
}

export function readGraph(options: DescribeCollectionRowsOptions): Graph {
  const { context, modelName, state } = options;
  const b: Builder = { graph: new Graph(context.contract), context };
  const parent = findRows(
    b,
    collectionSelectAst(context.contract, modelName, { ...state, includes: [] }),
    { filter: [], requires: [] },
  );
  b.graph.setResult(
    addIncludeNodes(b, parent, { modelName, tables: state.tables }, state.includes),
  );
  return b.graph;
}

async function statementHashes(
  graph: Graph,
  context: DescribeCollectionRowsOptions['context'],
  source: ActivitySource,
): Promise<readonly string[]> {
  const statements = graph
    .nodes()
    .flatMap(([, node]) => (node instanceof StatementNode ? node.statements : []));
  return Promise.all(
    statements.map((ast) =>
      source.planContentHash(
        withJoinedOrderByCounts(
          context,
          buildOrmQueryPlan(context.contract, ast, deriveParamsFromAst(ast).params),
        ),
      ),
    ),
  );
}

/** What a read's result depends on that no statement shows: the statements also send the columns that identify rows, a `limit(0)` include sends none, and `combine()` branch names exist only in the result. */
function includeTree(includes: readonly IncludeExpr[]): readonly unknown[] {
  return includes.map((include) => ({
    relation: include.relationName,
    cardinality: isToOneCardinality(include.cardinality) ? 'one' : 'many',
    ...includeKind(include),
  }));
}

function includeKind(include: IncludeExpr): Record<string, unknown> {
  if (include.combine !== undefined) {
    return {
      kind: 'combine',
      branches: combineBranchEntries(include.combine).map(([name, branch]) => ({
        name,
        ...(branch.kind === 'rows' ? rowsKind(branch.state) : scalarKind(branch.selector)),
      })),
    };
  }
  return include.scalar === undefined ? rowsKind(include.nested) : scalarKind(include.scalar);
}

function rowsKind(state: CollectionState): Record<string, unknown> {
  return { kind: 'rows', selection: state.selectedFields, includes: includeTree(state.includes) };
}

function scalarKind(scalar: IncludeScalar<unknown>): Record<string, unknown> {
  return { kind: 'scalar', fn: scalar.fn, column: scalar.column?.column };
}
