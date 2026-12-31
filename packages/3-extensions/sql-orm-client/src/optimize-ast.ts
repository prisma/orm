import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { AnyQueryAst } from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import type { SqlQueryPlan } from '@internal/sql-relational-core/plan';
import { joinIncludes } from './join-includes';
import { joinOrderByCounts } from './order-by-count';

/** Gives the plan of a select with subqueries an `optimizeAst` that reads related rows once for all rows, where the contract has no index that makes a subquery for each row cheap. */
export function withOptimizedAst<Row>(
  context: Pick<ExecutionContext<Contract<SqlStorage>>, 'contract' | 'databaseIndexesForeignKeys'>,
  plan: SqlQueryPlan<Row>,
): SqlQueryPlan<Row> {
  const { ast } = plan;
  const hasSubquery =
    ast.kind === 'select' &&
    [...(ast.orderBy ?? []), ...ast.projection].some(({ expr }) => expr.kind === 'subquery');
  return hasSubquery
    ? Object.freeze({
        ...plan,
        optimizeAst: (sent: AnyQueryAst) => joinIncludes(context, joinOrderByCounts(context, sent)),
      })
    : plan;
}
