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
import type { MongoValue } from '@internal/mongo-value';
import { blindCast } from '@internal/utils/casts';
import { mongoTargetError } from '../mongo-target-errors';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

/**
 * The values at `path` in `doc`. As in a MongoDB query, a path that meets an array before its last part continues into each element of the array that has the next part, so it can resolve to several values; `throughArray` says whether it did.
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

function evaluateFieldOp(op: string, actual: unknown, expected: MongoValue): boolean {
  switch (op) {
    case '$eq':
      return deepEqual(actual, expected);
    case '$ne':
      return !deepEqual(actual, expected);
    case '$gt':
      return (
        typeof actual === typeof expected &&
        blindCast<
          number,
          'Mongo comparison operands keep existing JavaScript relational semantics'
        >(actual) >
          blindCast<
            number,
            'Mongo comparison operands keep existing JavaScript relational semantics'
          >(expected)
      );
    case '$gte':
      return (
        typeof actual === typeof expected &&
        blindCast<
          number,
          'Mongo comparison operands keep existing JavaScript relational semantics'
        >(actual) >=
          blindCast<
            number,
            'Mongo comparison operands keep existing JavaScript relational semantics'
          >(expected)
      );
    case '$lt':
      return (
        typeof actual === typeof expected &&
        blindCast<
          number,
          'Mongo comparison operands keep existing JavaScript relational semantics'
        >(actual) <
          blindCast<
            number,
            'Mongo comparison operands keep existing JavaScript relational semantics'
          >(expected)
      );
    case '$lte':
      return (
        typeof actual === typeof expected &&
        blindCast<
          number,
          'Mongo comparison operands keep existing JavaScript relational semantics'
        >(actual) <=
          blindCast<
            number,
            'Mongo comparison operands keep existing JavaScript relational semantics'
          >(expected)
      );
    case '$in':
      return Array.isArray(expected) && expected.some((v) => deepEqual(actual, v));
    default:
      throw mongoTargetError(
        'MIGRATION.OPERATION_UNSUPPORTED',
        `Unsupported filter operator in migration check: ${op}`,
        { meta: { operator: op } },
      );
  }
}

export class FilterEvaluator implements MongoFilterVisitor<boolean> {
  private doc: Record<string, unknown> = {};

  evaluate(filter: MongoFilterExpr, doc: Record<string, unknown>): boolean {
    this.doc = doc;
    return filter.accept(this);
  }

  field(expr: MongoFieldFilter): boolean {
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
