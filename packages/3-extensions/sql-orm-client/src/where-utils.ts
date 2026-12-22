import { AndExpr, type AnyExpression } from '@internal/sql-relational-core/ast';

export function combineWhereExprs(filters: readonly AnyExpression[]): AnyExpression | undefined {
  if (filters.length === 0) {
    return undefined;
  }

  if (filters.length === 1) {
    return filters[0];
  }

  return AndExpr.of(filters);
}

export function conjunctsOf(where: AnyExpression | undefined): readonly AnyExpression[] {
  if (where === undefined) {
    return [];
  }
  return where.kind === 'and' ? where.exprs.flatMap(conjunctsOf) : [where];
}
