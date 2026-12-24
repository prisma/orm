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
import { deepEqual } from '@internal/mongo-schema-ir';
import { bsonClassTag, compareBsonScalars, type MongoValue } from '@internal/mongo-value';
import { blindCast } from '@internal/utils/casts';
import { mongoTargetError } from '../mongo-target-errors';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

/**
 * The values at `path` in `doc`. A part of the path that meets an array, and is not an index of it, continues into each element of the array that has that part, as in a MongoDB query, so the path can resolve to several values; `throughArray` says whether it did.
 */
function valuesAt(
  doc: Record<string, unknown>,
  path: string,
): { readonly values: readonly MongoValue[]; readonly throughArray: boolean } {
  let current: readonly unknown[] = [doc];
  let throughArray = false;
  for (const part of path.split('.')) {
    const next: unknown[] = [];
    for (const value of current) {
      if (Array.isArray(value) && !Object.hasOwn(value, part)) {
        throughArray = true;
        for (const element of value) {
          if (isRecord(element) && Object.hasOwn(element, part)) next.push(element[part]);
        }
      } else if (isRecord(value) && Object.hasOwn(value, part)) {
        next.push(value[part]);
      }
    }
    current = next;
  }
  return {
    values: current.map((value) =>
      blindCast<MongoValue, 'inspection documents expose Mongo-compatible field values'>(value),
    ),
    throughArray,
  };
}

const SUPPORTED_FIELD_OPERATORS: ReadonlySet<string> = new Set([
  '$eq',
  '$ne',
  '$gt',
  '$gte',
  '$lt',
  '$lte',
  '$in',
]);

function unsupportedOperator(op: string) {
  return mongoTargetError(
    'MIGRATION.OPERATION_UNSUPPORTED',
    `Unsupported filter operator in migration check: ${op}`,
    { meta: { operator: op } },
  );
}

function isRegularExpression(value: unknown): boolean {
  return (
    value instanceof RegExp ||
    (typeof value === 'object' && value !== null && bsonClassTag(value) === 'BSONRegExp')
  );
}

function evaluateFieldOp(op: string, actual: unknown, expected: MongoValue): boolean {
  switch (op) {
    case '$eq':
      return deepEqual(actual, expected);
    case '$ne':
      return !deepEqual(actual, expected);
    case '$gt':
      return compareBsonScalars(actual, expected) === 1;
    case '$gte':
      return (compareBsonScalars(actual, expected) ?? -1) >= 0;
    case '$lt':
      return compareBsonScalars(actual, expected) === -1;
    case '$lte':
      return (compareBsonScalars(actual, expected) ?? 1) <= 0;
    case '$in':
      return Array.isArray(expected) && expected.some((v) => deepEqual(actual, v));
    default:
      throw unsupportedOperator(op);
  }
}

/**
 * Evaluates a migration check's filter against one document the check's source returned, such as a collection's listing. It follows MongoDB's query rules, except where this says otherwise.
 *
 * - A path that meets an array before its end continues into the array's elements, as MongoDB does. A comparison then holds when any value the path reaches satisfies it, and `$ne` when every value does; `$exists` holds when the path reaches any value.
 * - The value at the end of the path is compared whole, even when it is an array: `{ tags: 'a' }` does not match `tags: ['a', 'b']`, where MongoDB would match. Checks compare validator types such as `bsonType: ['string', 'null']`, and matching an element there would take a nullable field for a field that cannot be null.
 * - `$gt`, `$gte`, `$lt` and `$lte` hold only between two values of the same type, as in MongoDB. Two arrays, documents or regular expressions have no order here.
 * - `$expr`, and `$in` with a regular expression, are not supported.
 */
export class FilterEvaluator implements MongoFilterVisitor<boolean> {
  private doc: Record<string, unknown> = {};

  evaluate(filter: MongoFilterExpr, doc: Record<string, unknown>): boolean {
    this.doc = doc;
    return filter.accept(this);
  }

  field(expr: MongoFieldFilter): boolean {
    if (!SUPPORTED_FIELD_OPERATORS.has(expr.op)) throw unsupportedOperator(expr.op);
    if (expr.op === '$in' && Array.isArray(expr.value) && expr.value.some(isRegularExpression)) {
      throw unsupportedOperator('$in with a regular expression');
    }
    const { values, throughArray } = valuesAt(this.doc, expr.field);
    if (!throughArray) return evaluateFieldOp(expr.op, values[0], expr.value);
    return expr.op === '$ne'
      ? values.every((value) => evaluateFieldOp(expr.op, value, expr.value))
      : values.some((value) => evaluateFieldOp(expr.op, value, expr.value));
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

  exists(expr: MongoExistsExpr): boolean {
    const has = valuesAt(this.doc, expr.field).values.some((value) => value !== undefined);
    return expr.exists ? has : !has;
  }

  expr(_expr: MongoExprFilter): boolean {
    throw mongoTargetError(
      'MIGRATION.OPERATION_UNSUPPORTED',
      'Aggregation expression filters are not supported in migration checks',
      { meta: { operator: '$expr' } },
    );
  }
}
