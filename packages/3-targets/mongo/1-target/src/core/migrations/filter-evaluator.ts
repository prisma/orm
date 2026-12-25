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
import { deepEqual } from '@internal/mongo-schema-ir';
import {
  bsonClassTag,
  compareBsonScalars,
  documentEntries,
  type MongoValue,
} from '@internal/mongo-value';
import { blindCast } from '@internal/utils/casts';
import { mongoTargetError } from '../mongo-target-errors';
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

/**
 * Refuses the collection or the database of a reference the driver reads alike for two documents: its `DBRef` splits a collection name with one dot, so `{ $ref: 'fs.files' }` and `{ $ref: 'files', $db: 'fs' }` become the same.
 */
function refuseAmbiguousReference(value: unknown): void {
  if (!isReference(value)) return;
  const db: unknown = Reflect.get(value, 'db');
  const name = String(Reflect.get(value, 'collection'));
  if (typeof db !== 'string' || name.includes('.')) return;
  throw unsupported(
    `Unsupported reference in migration check: the MongoDB driver reads a reference to the collection "${db}.${name}" and one to "${name}" in the database "${db}" alike, so the check cannot tell them apart`,
    '$ref',
  );
}

/** Refuses such a reference anywhere in a value that equals the document or the array a check compares it with under one reading. */
function refuseAmbiguousReferences(value: unknown): void {
  refuseAmbiguousReference(value);
  if (Array.isArray(value)) for (const entry of value) refuseAmbiguousReferences(entry);
  else if (isPlainDocument(value) || isReference(value)) {
    for (const [, entry] of documentEntries(value)) refuseAmbiguousReferences(entry);
  }
}

/** A value with each reference in the one form the driver reads its two readings as, so that values which differ in this form differ whichever reading was stored. */
export function asDriverReads(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(asDriverReads);
  if (!isPlainDocument(value) && !isReference(value)) return value;
  const document = Object.fromEntries(
    documentEntries(value).map(([name, entry]) => [name, asDriverReads(entry)]),
  );
  const { $ref, $id, $db, ...rest } = document;
  const isReadAsReference =
    typeof $ref === 'string' &&
    $id !== undefined &&
    $id !== null &&
    ($db === undefined || typeof $db === 'string') &&
    !Object.keys(rest).some((name) => name.startsWith('$'));
  if (!isReadAsReference) return document;
  const [db, collection, ...more] = $ref.split('.');
  return collection === undefined || more.length > 0
    ? { $ref, $id, $db, ...rest }
    : { $ref: collection, $id, $db: db, ...rest };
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

const LET_MONGODB_COMPARE =
  "In migration.ts, put the condition in the $match of the check's query, where MongoDB evaluates it, and run the file again. If another database has applied this migration, that changes its hash, and `migration status` no longer shows it as applied there.";

function unsupported(message: string, operator: string) {
  return mongoTargetError('MIGRATION.OPERATION_UNSUPPORTED', message, {
    fix: LET_MONGODB_COMPARE,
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
  const mayBeEqual = compared.some(
    (value) =>
      (Array.isArray(value) || isPlainDocument(value)) &&
      deepEqual(asDriverReads(actual), asDriverReads(value)),
  );
  if (mayBeEqual) refuseAmbiguousReferences(actual);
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
 * - The collection and the database of a reference are refused when the driver reads two different documents alike and the result depends on which one is stored; see `refuseAmbiguousReference`.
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
    throw mongoTargetError(
      'MIGRATION.OPERATION_UNSUPPORTED',
      'Aggregation expression filters are not supported in migration checks',
      { fix: LET_MONGODB_COMPARE, meta: { operator: '$expr' } },
    );
  }
}

/**
 * Evaluates a check of what the database lists, such as a collection's options. It takes two references the driver reads alike as equal where it compares a whole value, instead of refusing: otherwise an operation that sets a validator with such a reference could never tell that it ran.
 */
export class ListingFilterEvaluator extends FilterEvaluator {
  private listed: Record<string, unknown> = {};

  override evaluate(filter: MongoFilterExpr, info: Record<string, unknown>): boolean {
    this.listed = info;
    return super.evaluate(filter, info);
  }

  override field(expr: MongoFieldFilter): boolean {
    const isWhole = (value: unknown) => Array.isArray(value) || isPlainDocument(value);
    const comparesWhole =
      expr.op === '$in' && Array.isArray(expr.value)
        ? expr.value.some(isWhole)
        : isWhole(expr.value);
    if (!comparesWhole) return super.field(expr);
    return new FilterEvaluator().evaluate(
      MongoFieldFilter.of(
        expr.field,
        expr.op,
        blindCast<MongoValue, 'a document or an array stays one'>(asDriverReads(expr.value)),
      ),
      blindCast<Record<string, unknown>, 'a document stays one'>(asDriverReads(this.listed)),
    );
  }
}
