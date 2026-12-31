import type { AnyExpression, ExprVisitor, SelectAst } from '@internal/sql-relational-core/ast';

/** Whether a select that a statement holds twice returns the same rows both times. Raw SQL, operations and function calls may give another value each time, as `random()` does, and a limit may keep other rows. */
export function isRepeatable(select: SelectAst): boolean {
  const { from, joins = [], projection, where, groupBy = [] } = select;
  const sources = [...(from === undefined ? [] : [from]), ...joins.map(({ source }) => source)];
  return (
    select.commonTableExpressions === undefined &&
    select.distinctOn === undefined &&
    select.having === undefined &&
    select.limit === undefined &&
    select.offset === undefined &&
    sources.every(({ kind }) => kind === 'table-source') &&
    joins.every(({ on }) => on.kind === 'eq-col-join-on' || on.accept(repeatable)) &&
    projection.every(({ expr }) => expr.accept(repeatable)) &&
    all(groupBy) &&
    (where === undefined || where.accept(repeatable))
  );
}

const yes = () => true;
const no = () => false;
const all = (exprs: readonly AnyExpression[]) => exprs.every((expr) => expr.accept(repeatable));

const repeatable: ExprVisitor<boolean> = {
  columnRef: yes,
  literal: yes,
  param: yes,
  preparedParam: yes,
  list: ({ values }) => all(values),
  binary: ({ left, right }) => all([left, right]),
  and: ({ exprs }) => all(exprs),
  or: ({ exprs }) => all(exprs),
  not: ({ expr }) => all([expr]),
  nullCheck: ({ expr }) => all([expr]),
  cast: ({ expr }) => all([expr]),
  exists: ({ subquery }) => isRepeatable(subquery),
  subquery: ({ query }) => isRepeatable(query),
  aggregate: ({ expr }) => expr === undefined || all([expr]),
  identifierRef: no,
  operation: no,
  windowFunc: no,
  functionCall: no,
  case: no,
  jsonObject: no,
  jsonArrayAgg: no,
  rawExpr: no,
};
