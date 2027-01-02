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
import {
  bsonClassTag,
  compareBsonScalars,
  documentEntries,
  type MongoValue,
} from '@internal/mongo-value';
import { type Advice, correctOrGoAround, mongoTargetError } from '../mongo-target-errors';
import { isPlainObject } from '../value-walk';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

/** What a path finds where a document lacks it. A stored field can be `undefined`: the driver reads the deprecated BSON type of that name so. */
const MISSING = Symbol('a missing field');

function isReference(value: unknown): value is object {
  return isRecord(value) && bsonClassTag(value) === 'DBRef';
}

/** A `DBRef`, which the driver makes of any `{ $ref, $id }`, as that document; any other value as it is. */
function withoutDbRef(value: unknown): unknown {
  return isReference(value) ? Object.fromEntries(documentEntries(value)) : value;
}

function isAmbiguousReference(value: unknown): value is object {
  return (
    isReference(value) &&
    typeof Reflect.get(value, 'db') === 'string' &&
    !String(Reflect.get(value, 'collection')).includes('.')
  );
}

/** Whether `value` holds a reference that no check can compare; see {@link refuseAmbiguousReference}. */
export function holdsAmbiguousReference(value: unknown): boolean {
  if (isAmbiguousReference(value)) return true;
  if (Array.isArray(value)) return value.some(holdsAmbiguousReference);
  return (
    (isPlainDocument(value) || isReference(value)) &&
    documentEntries(value).some(([, entry]) => holdsAmbiguousReference(entry))
  );
}

/**
 * Refuses the collection or the database of a reference the driver reads alike for two documents: its `DBRef` splits a collection name with one dot, so `{ $ref: 'fs.files' }` and `{ $ref: 'files', $db: 'fs' }` become the same.
 */
function refuseAmbiguousReference(value: unknown): void {
  if (!isAmbiguousReference(value)) return;
  const db = String(Reflect.get(value, 'db'));
  const name = String(Reflect.get(value, 'collection'));
  throw unsupported(
    `Unsupported reference in migration check: the MongoDB driver reads a reference to the collection "${db}.${name}" and one to "${name}" in the database "${db}" alike, so the check cannot tell them apart`,
    '$ref',
  );
}

/** Refuses such a reference anywhere in a value that a check compares with a document or an array. */
function refuseAmbiguousReferences(value: unknown): void {
  refuseAmbiguousReference(value);
  if (Array.isArray(value)) for (const entry of value) refuseAmbiguousReferences(entry);
  else if (isPlainDocument(value) || isReference(value)) {
    for (const [, entry] of documentEntries(value)) refuseAmbiguousReferences(entry);
  }
}

function isPlainDocument(value: unknown): value is object {
  return isRecord(value) && isPlainObject(value);
}

/** What the member `part` of a value is looked up in. */
function memberSource(value: unknown, part: string): unknown {
  if (part === '$ref' || part === '$db') refuseAmbiguousReference(value);
  return withoutDbRef(value);
}

/**
 * The values at `path` in `doc`, `MISSING` where a document lacks a part of it. A part of the path that meets an array, and is not an index of it, continues into each document in the array, as in a MongoDB query, so the path can resolve to several values; `throughArray` says whether it did.
 */
function valuesAt(
  doc: Record<string, unknown>,
  path: string,
): { readonly values: readonly unknown[]; readonly throughArray: boolean } {
  let current: readonly unknown[] = [doc];
  let throughArray = false;
  for (const part of path.split('.')) {
    const next: unknown[] = [];
    for (const found of current) {
      const value = memberSource(found, part);
      if (Array.isArray(value) && !Object.hasOwn(value, part)) {
        throughArray = true;
        for (const entry of value) {
          const element = memberSource(entry, part);
          if (isRecord(element) && Object.hasOwn(element, part)) next.push(element[part]);
          else if (isPlainDocument(element)) next.push(MISSING);
        }
      } else {
        next.push(isRecord(value) && Object.hasOwn(value, part) ? value[part] : MISSING);
      }
    }
    current = next;
  }
  return { values: current, throughArray };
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

const changeCheck = (change: string): Advice =>
  correctOrGoAround('MIGRATION.OPERATION_UNSUPPORTED', change);

const LET_MONGODB_COMPARE = changeCheck(
  "put the condition in the $match of the check's query, where MongoDB evaluates it",
);

/** For a check on the list of indexes or collections, which has no query to put a condition in. */
export const COMPARE_LISTED = changeCheck(
  'write the condition with $exists, $eq, $ne or $in, or with $gt, $gte, $lt or $lte and a number, a string, a boolean, a date, an ObjectId, a timestamp or binary data, which a check on a list of indexes or collections can compare',
);

function unsupported(message: string, operator: string) {
  return mongoTargetError('MIGRATION.OPERATION_UNSUPPORTED', message, {
    ...LET_MONGODB_COMPARE,
    meta: { operator },
  });
}

function unsupportedOperator(op: string) {
  return unsupported(`Unsupported filter operator in migration check: ${op}`, op);
}

function isRegularExpression(value: unknown): boolean {
  return (
    value instanceof RegExp ||
    (typeof value === 'object' && value !== null && bsonClassTag(value) === 'BSONRegExp')
  );
}

const ORDERING_OPERATORS: ReadonlySet<string> = new Set(['$gt', '$gte', '$lt', '$lte']);

/** Refuses a comparison that MongoDB makes and this evaluator does not: taking it for one that never holds would skip the operation whose check it is. */
function assertComparable({ op, value }: MongoFieldFilter): void {
  if (!SUPPORTED_FIELD_OPERATORS.has(op)) throw unsupportedOperator(op);
  if (op === '$in' && Array.isArray(value) && value.some(isRegularExpression)) {
    throw unsupportedOperator('$in with a regular expression');
  }
  if (ORDERING_OPERATORS.has(op) && compareBsonScalars(value, value) === undefined) {
    throw unsupportedOperator(
      `${op} with a value other than null, a number, a string, a boolean, a date, an ObjectId, a timestamp or binary data`,
    );
  }
}

/** Refuses to order a stored date that a JavaScript `Date` cannot hold, which the driver reads as an invalid date. MongoDB does order it. */
function refuseDateOutOfRange(op: string, value: unknown): void {
  if (value instanceof Date && Number.isNaN(value.getTime())) {
    throw unsupported(
      `Unsupported date in migration check: a document holds a date outside the range JavaScript can represent, so ${op} cannot compare it`,
      op,
    );
  }
}

function evaluateFieldOp(op: string, found: unknown, expected: MongoValue): boolean {
  const actual = found === MISSING ? null : found;
  const compared: readonly unknown[] =
    op === '$in' && Array.isArray(expected) ? expected : [expected];
  if (compared.some((value) => Array.isArray(value) || isPlainDocument(value))) {
    refuseAmbiguousReferences(actual);
  }
  if (ORDERING_OPERATORS.has(op) && expected instanceof Date) refuseDateOutOfRange(op, actual);
  if (actual === undefined && compared.includes(null)) {
    throw unsupported(
      `Unsupported value in migration check: a document holds the deprecated BSON type Undefined, which MongoDB 8 does not take for null and earlier versions do, so ${op} cannot compare it with null`,
      op,
    );
  }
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
 * - A missing field equals `null`, as in MongoDB. Comparing a stored BSON Undefined with `null` is refused, because MongoDB's versions differ.
 * - `$gt`, `$gte`, `$lt` and `$lte` hold only between two values of the same type, as in MongoDB. Comparing with a value `compareBsonScalars` gives no order, such as a document, `MinKey` or `NaN`, is not supported.
 * - `$expr`, and `$in` with a regular expression, are not supported.
 * - Ordering a stored date outside the range of a JavaScript `Date` is refused.
 * - The collection and the database of a reference are refused when the driver reads two different documents alike; see `refuseAmbiguousReference`.
 */
export class FilterEvaluator implements MongoFilterVisitor<boolean> {
  private doc: Record<string, unknown> = {};

  evaluate(filter: MongoFilterExpr, doc: Record<string, unknown>): boolean {
    this.doc = doc;
    return filter.accept(this);
  }

  field(expr: MongoFieldFilter): boolean {
    assertComparable(expr);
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
    const has = valuesAt(this.doc, expr.field).values.some((value) => value !== MISSING);
    return expr.exists ? has : !has;
  }

  expr(_expr: MongoExprFilter): boolean {
    throw unsupported(
      'Aggregation expression filters are not supported in migration checks',
      '$expr',
    );
  }
}
