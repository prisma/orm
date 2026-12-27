import type {
  MongoAndExpr,
  MongoExistsExpr,
  MongoExprFilter,
  MongoFieldFilter,
  MongoFilterExpr,
  MongoFilterVisitor,
  MongoNotExpr,
  MongoOrExpr,
} from '@internal/mongo-query-ast/control';
import { ListingFilterEvaluator } from './filter-evaluator';

/**
 * Evaluates a migration check's filter against an index as `listIndexes` reports it. MongoDB gives an index created without a collation its collection's default one and reports that, and reports none for the `simple` collation. So the index has a collation of its own only when it does not inherit the collection's, and one reported without a collation compares as `simple`. ADR 188 has the table of cases.
 */
export class IndexFilterEvaluator implements MongoFilterVisitor<boolean> {
  private readonly evaluator = new ListingFilterEvaluator();
  private readonly withCollation: Record<string, unknown>;

  constructor(
    private readonly index: Record<string, unknown>,
    private readonly inheritsCollation: boolean,
  ) {
    this.withCollation =
      index['collation'] === undefined ? { ...index, collation: { locale: 'simple' } } : index;
  }

  evaluate(filter: MongoFilterExpr): boolean {
    return filter.accept(this);
  }

  field(expr: MongoFieldFilter): boolean {
    return this.evaluator.evaluate(expr, this.withCollation);
  }

  exists(expr: MongoExistsExpr): boolean {
    if (expr.field === 'collation') return expr.exists === !this.inheritsCollation;
    return this.evaluator.evaluate(expr, this.inheritsCollation ? this.index : this.withCollation);
  }

  and(expr: MongoAndExpr): boolean {
    return expr.exprs.every((child) => child.accept(this));
  }

  or(expr: MongoOrExpr): boolean {
    return expr.exprs.some((child) => child.accept(this));
  }

  not(expr: MongoNotExpr): boolean {
    return !expr.expr.accept(this);
  }

  expr(expr: MongoExprFilter): boolean {
    return this.evaluator.evaluate(expr, this.index);
  }
}
