import {
  type MongoAndExpr,
  type MongoExistsExpr,
  type MongoExprFilter,
  MongoFieldFilter,
  type MongoFilterExpr,
  type MongoFilterVisitor,
  type MongoNotExpr,
  type MongoOrExpr,
} from '@internal/mongo-query-ast/control';
import { documentEntries, type MongoValue } from '@internal/mongo-value';
import { blindCast } from '@internal/utils/casts';
import { isPlainObject } from '../value-walk';
import { FilterEvaluator } from './filter-evaluator';

const ORDER_FREE_OPTIONS: ReadonlySet<string> = new Set([
  'partialFilterExpression',
  'wildcardProjection',
]);

const LISTS_OF_CONDITIONS: ReadonlySet<string> = new Set(['$and', '$or', '$nor']);

function isDocument(value: unknown): value is object {
  return typeof value === 'object' && value !== null && isPlainObject(value);
}

function sortedEntries(document: object): [string, unknown][] {
  return documentEntries(document).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/** The document, or each one of a list, with its fields and the operators of each condition in one order. A value compared with is left as it is: MongoDB takes `{ x: 1, y: 2 }` and `{ y: 2, x: 1 }` for two values. */
function inOneOrder(document: unknown): unknown {
  if (Array.isArray(document)) return document.map(inOneOrder);
  if (!isDocument(document)) return document;
  return Object.fromEntries(
    sortedEntries(document).map(([key, value]) => {
      if (LISTS_OF_CONDITIONS.has(key)) return [key, inOneOrder(value)];
      const isCondition =
        isDocument(value) && documentEntries(value).some(([operator]) => operator.startsWith('$'));
      return [key, isCondition ? Object.fromEntries(sortedEntries(value)) : value];
    }),
  );
}

/**
 * Evaluates a migration check's filter against an index as `listIndexes` reports it. MongoDB gives an index created without a collation its collection's default one and reports that, and reports none for the `simple` collation. So the index has a collation of its own only when it does not inherit the collection's, and one reported without a collation compares as `simple`. ADR 188 has the table of cases.
 *
 * A partial filter and a wildcard projection are compared whatever the order of their fields, because MongoDB does not tell two indexes apart by it.
 */
export class IndexFilterEvaluator implements MongoFilterVisitor<boolean> {
  private readonly evaluator = new FilterEvaluator();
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
    if (ORDER_FREE_OPTIONS.has(expr.field) && Object.hasOwn(this.index, expr.field)) {
      return this.evaluator.evaluate(
        MongoFieldFilter.of(
          expr.field,
          expr.op,
          blindCast<MongoValue, 'the same document with its fields in another order'>(
            inOneOrder(expr.value),
          ),
        ),
        { [expr.field]: inOneOrder(this.index[expr.field]) },
      );
    }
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
