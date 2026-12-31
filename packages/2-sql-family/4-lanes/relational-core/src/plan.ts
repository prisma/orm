import type { Contract } from '@internal/contract/types';
import type { AsyncIterableResult, QueryPlan } from '@internal/framework-components/runtime';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { AnyQueryAst } from './ast/types';

/**
 * A SQL query plan produced by a lane before lowering.
 *
 * Lanes build ASTs and metadata but do not perform SQL lowering. The `sql`
 * field is absent — `RuntimeCore` (the runtime base class in
 * `@internal/framework-components/runtime`) drives lowering via the
 * SQL adapter and produces a `SqlExecutionPlan`.
 *
 * Extends the framework-level `QueryPlan<Row>` marker (`meta + _row`) and
 * adds SQL-specific fields (`ast`, `params`). The phantom `_row` property
 * (inherited from `QueryPlan`) is what `ResultType<P>` inspects to recover
 * the row type.
 */
export interface SqlQueryPlan<Row = unknown> extends QueryPlan<Row> {
  readonly ast: AnyQueryAst;
  readonly params: readonly unknown[];
  /**
   * Returns a query tree that asks for the same result and that the database is expected to run faster, or the same tree if there is none. The runtime calls it on the tree that is left after all `beforeCompile` hooks, unless a middleware has a hook that receives the sent plan.
   */
  readonly optimizeAst?: (ast: AnyQueryAst) => AnyQueryAst;
}

export interface Preparable<DbRow, Result> {
  readonly plan: SqlQueryPlan<DbRow>;
  consume(rows: AsyncIterableResult<DbRow>): Result;
}

/**
 * Wraps an `AnyQueryAst` (typically a `RawQueryAst`, minted by a raw statement
 * terminator or package-internally by an extension's migration factory) in a
 * fully-populated `SqlQueryPlan` whose `meta` is sourced from the supplied
 * contract.
 *
 * Centralising the envelope here means consumers (raw statement terminators,
 * cipherstash migration factories) cannot drift on `storageHash` /
 * `target` / `targetFamily`, which would otherwise surface as a subtle
 * `assertContractMatches` failure inside `dataTransform`. `params` defaults
 * to `[]` because parameters embedded in the AST as `ParamRef`s are resolved
 * at lowering time (`encodeParams` walks `plan.ast.collectParamRefs()`),
 * not at plan-construction time.
 *
 * The default `laneId` of `'raw'` reflects raw-SQL plans' standard lane tag;
 * callers (e.g. a future `sql-raw-factory`) may override to differentiate
 * the plan's provenance.
 */
export function planFromAst<Row = unknown>(
  ast: AnyQueryAst,
  contract: Contract<SqlStorage>,
  laneId = 'raw',
): SqlQueryPlan<Row> {
  return {
    ast,
    params: [],
    meta: {
      target: contract.target,
      targetFamily: contract.targetFamily,
      storageHash: contract.storage.storageHash,
      lane: laneId,
    },
  };
}
