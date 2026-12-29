import { DOCUMENT_ID } from '@internal/mongo-contract';
import { UPSERT_INSERTING_FIELD } from '@internal/mongo-contract/stored-names';
import {
  MongoAddFieldsStage,
  MongoAggArrayFilter,
  MongoAggCond,
  type MongoAggExpr,
  MongoAggFieldRef,
  MongoAggLet,
  MongoAggLiteral,
  MongoAggOperator,
  MongoAndExpr,
  MongoExistsExpr,
  MongoFieldFilter,
  type MongoFilterExpr,
  type MongoUpdatePipelineStage,
} from '@internal/mongo-query-ast/execution';
import { MongoParamRef, type MongoValue } from '@internal/mongo-value';
import { isDocumentIdEquality } from './document-id';
import { ormError } from './orm-errors';

const REMOVE = MongoAggFieldRef.of('$REMOVE');

function namesDocumentId(filter: MongoFilterExpr): boolean {
  switch (filter.kind) {
    case 'field':
    case 'exists':
      return filter.field.split('.')[0] === DOCUMENT_ID;
    case 'and':
    case 'or':
      return filter.exprs.some(namesDocumentId);
    case 'not':
      return namesDocumentId(filter.expr);
    case 'expr':
      return false;
  }
}

function equal(left: MongoAggExpr, right: MongoAggExpr): MongoAggExpr {
  return MongoAggOperator.of('$eq', [left, right]);
}

function not(expr: MongoAggExpr): MongoAggExpr {
  return MongoAggOperator.of('$not', [expr]);
}

function both(...exprs: MongoAggExpr[]): MongoAggExpr {
  return MongoAggOperator.of('$and', exprs);
}

function either(...exprs: MongoAggExpr[]): MongoAggExpr {
  return MongoAggOperator.of('$or', exprs);
}

function hasType(expr: MongoAggExpr, bsonType: string): MongoAggExpr {
  return equal(MongoAggOperator.of('$type', expr), MongoAggLiteral.of(bsonType));
}

function isAbsentOrNull(expr: MongoAggExpr): MongoAggExpr {
  return equal(
    MongoAggOperator.of('$ifNull', [expr, MongoAggLiteral.of(null)]),
    MongoAggLiteral.of(null),
  );
}

/** Makes the server refuse the update with `text` and `detail` in its message. A pipeline cannot raise an error, but converting a text that is not a number fails. `detail` has to depend on the stored document, or MongoDB may evaluate it, and fail, while it optimises the pipeline. */
function refuseUpdate(text: string, detail: MongoAggExpr): MongoAggExpr {
  return MongoAggOperator.of(
    '$toLong',
    MongoAggOperator.concat(MongoAggLiteral.of(text), MongoAggOperator.of('$toString', detail)),
  );
}

/** `whenPresent` for a field that holds a value, and `whenAbsent` for one that is absent. A stored `null` fails, as it does in the update operator. */
function onStoredValue(
  operator: string,
  field: string,
  whenAbsent: MongoAggExpr,
  whenPresent: MongoAggExpr,
): MongoAggExpr {
  const current = MongoAggFieldRef.of(field);
  return MongoAggCond.of(
    hasType(current, 'missing'),
    whenAbsent,
    MongoAggCond.of(
      isAbsentOrNull(current),
      refuseUpdate(
        `upsert: ${operator} cannot change "${field}", because the stored value is `,
        MongoAggOperator.of('$type', current),
      ),
      whenPresent,
    ),
  );
}

/** The stored value of `field`, or `fallback` while the field is absent. */
function storedValueOr(operator: string, field: string, fallback: unknown): MongoAggExpr {
  return onStoredValue(operator, field, MongoAggLiteral.of(fallback), MongoAggFieldRef.of(field));
}

/** Binds `value` once, so it is sent and encoded once however often `use` refers to it. */
function withValue(value: MongoValue, use: (bound: MongoAggExpr) => MongoAggExpr): MongoAggExpr {
  return MongoAggLet.of({ value: MongoAggLiteral.of(value) }, use(MongoAggFieldRef.of('$value')));
}

/**
 * `$inc` and `$mul`. Where those fail, `$add` and `$multiply` answer with another type: a double, rounded, for an integer past the 64-bit range, and a date for a stored date. The update is refused instead.
 */
function arithmetic(
  operator: '$inc' | '$mul',
  field: string,
  compute: (current: MongoAggExpr, operand: MongoAggExpr) => MongoAggExpr,
  operand: MongoValue,
): MongoAggExpr {
  const current = MongoAggFieldRef.of(field);
  const result = MongoAggFieldRef.of('$result');
  return withValue(operand, (value) =>
    MongoAggLet.of(
      { result: compute(storedValueOr(operator, field, 0), value) },
      MongoAggCond.of(
        either(
          hasType(result, 'date'),
          both(
            hasType(result, 'double'),
            not(hasType(current, 'double')),
            not(hasType(value, 'double')),
          ),
        ),
        refuseUpdate(`upsert: the result of ${operator} on "${field}" is out of range: `, result),
        result,
      ),
    ),
  );
}

function popped(field: string, end: unknown): MongoAggExpr {
  const list = MongoAggFieldRef.of(field);
  const size = MongoAggOperator.size(list);
  return onStoredValue(
    '$pop',
    field,
    list,
    MongoAggCond.of(
      MongoAggOperator.of('$lte', [size, MongoAggLiteral.of(1)]),
      MongoAggLiteral.of([]),
      MongoAggOperator.of('$slice', [
        list,
        MongoAggLiteral.of(end === -1 ? 1 : 0),
        MongoAggOperator.subtract(size, MongoAggLiteral.of(1)),
      ]),
    ),
  );
}

function pushed(field: string, value: MongoValue): MongoAggExpr {
  return MongoAggOperator.of('$concatArrays', [
    storedValueOr('$push', field, []),
    MongoAggLiteral.of([value]),
  ]);
}

function addedToSet(field: string, value: MongoValue): MongoAggExpr {
  const [added, list] = [MongoAggFieldRef.of('$added'), MongoAggFieldRef.of('$list')];
  return MongoAggLet.of(
    { added: MongoAggLiteral.of([value]), list: storedValueOr('$addToSet', field, []) },
    MongoAggCond.of(
      MongoAggOperator.of('$setIsSubset', [added, list]),
      list,
      MongoAggOperator.of('$concatArrays', [list, added]),
    ),
  );
}

function plainValueOf(value: MongoValue): unknown {
  return value instanceof MongoParamRef ? value.value : value;
}

function isPlainDocument(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasOperatorKey(value: unknown): boolean {
  return isPlainDocument(value) && Object.keys(value).some((key) => key.startsWith('$'));
}

function unsupportedOperand(method: string, field: string, reason: string): string {
  return `upsert() cannot apply ${method} to "${field}": ${reason}. Set the whole field instead, or use updateFirst for this change, which inserts nothing when no document matches.`;
}

function refuseOperand(method: string, field: string, reason: string): never {
  throw ormError('ORM.OPERATION_UNSUPPORTED', unsupportedOperand(method, field, reason), {
    meta: { method: 'upsert', field },
  });
}

function refuseOperators(method: string, field: string, value: MongoValue): void {
  if (hasOperatorKey(plainValueOf(value))) {
    refuseOperand(method, field, 'its value has a key that starts with "$", a MongoDB operator');
  }
}

/** A JavaScript `RegExp` or the `BSONRegExp` of the `bson` package, recognised by its tag because the driver loads its own copy of `bson`. A plain object with a `_bsontype` key is a document. */
function isRegularExpression(value: unknown): boolean {
  return (
    value instanceof RegExp ||
    (typeof value === 'object' &&
      value !== null &&
      !isPlainDocument(value) &&
      '_bsontype' in value &&
      value._bsontype === 'BSONRegExp')
  );
}

function refusePattern(field: string, value: MongoValue): void {
  if (isRegularExpression(plainValueOf(value))) {
    refuseOperand('pull', field, 'it cannot match a regular expression');
  }
}

/** `matches`, unless `value` has one of `conditionTypes` once its codec has encoded it: `$pull` uses such a value as a condition, and an expression cannot. Only the server sees the encoded value. */
function unlessCondition(
  field: string,
  current: MongoAggExpr,
  value: MongoAggExpr,
  conditionTypes: readonly string[],
  matches: MongoAggExpr,
): MongoAggExpr {
  return MongoAggCond.of(
    either(...conditionTypes.map((type) => hasType(value, type))),
    refuseUpdate(
      `${unsupportedOperand('pull', field, 'its codec encodes the value to a document or a regular expression, which it cannot match')} The value it was compared with is of type `,
      MongoAggOperator.of('$type', current),
    ),
    matches,
  );
}

/** A member of a list item compared as a MongoDB query compares it: `null` also matches an absent member, and any value matches a list that contains it. */
function memberMatches(path: string, member: MongoAggExpr, value: MongoValue): MongoAggExpr {
  return withValue(value, (bound) =>
    unlessCondition(
      path,
      member,
      bound,
      ['regex'],
      either(
        equal(member, bound),
        both(hasType(bound, 'null'), hasType(member, 'missing')),
        both(MongoAggOperator.of('$isArray', member), MongoAggOperator.of('$in', [bound, member])),
      ),
    ),
  );
}

function pullMatch(field: string, item: MongoAggExpr, value: MongoValue): MongoAggExpr {
  refuseOperators('pull', field, value);
  refusePattern(field, value);
  if (!isPlainDocument(plainValueOf(value))) {
    return withValue(value, (bound) =>
      unlessCondition(field, item, bound, ['object', 'regex'], equal(item, bound)),
    );
  }
  if (!isPlainDocument(value)) {
    return refuseOperand(
      'pull',
      field,
      'it cannot match a document in a list of JSON or BSON values',
    );
  }
  return both(
    hasType(item, 'object'),
    ...Object.entries(value).map(([key, member]) => {
      const path = `${field}.${key}`;
      if (key.includes('.')) refuseOperand('pull', path, 'it cannot match a member by a dot path');
      refuseOperators('pull', path, member);
      refusePattern(path, member);
      return memberMatches(path, MongoAggFieldRef.of(`$item.${key}`), member);
    }),
  );
}

function pulled(field: string, value: MongoValue): MongoAggExpr {
  return onStoredValue(
    '$pull',
    field,
    MongoAggFieldRef.of(field),
    MongoAggArrayFilter.of(
      MongoAggFieldRef.of(field),
      not(pullMatch(field, MongoAggFieldRef.of('$item'), value)),
      'item',
    ),
  );
}

/** What the update operator leaves in the field of a matched document. The update fails where the operator does, such as on a stored `null`. */
function updatedValue(operator: string, field: string, value: MongoValue): MongoAggExpr {
  switch (operator) {
    case '$set':
      return MongoAggLiteral.of(value);
    case '$unset':
      return REMOVE;
    case '$inc':
      return arithmetic(operator, field, (a, b) => MongoAggOperator.add(a, b), value);
    case '$mul':
      return arithmetic(operator, field, (a, b) => MongoAggOperator.multiply(a, b), value);
    case '$push':
      refuseOperators('push', field, value);
      return pushed(field, value);
    case '$addToSet':
      refuseOperators('addToSet', field, value);
      return addedToSet(field, value);
    case '$pull':
      return pulled(field, value);
    case '$pop':
      return popped(field, plainValueOf(value));
    default:
      throw ormError(
        'ORM.OPERATION_UNSUPPORTED',
        `upsert() cannot apply ${operator} to "${field}".`,
        { meta: { method: 'upsert', field, operator } },
      );
  }
}

function updatedValues(
  update: Readonly<Record<string, Readonly<Record<string, MongoValue>>>>,
): ReadonlyMap<string, MongoAggExpr> {
  const values = new Map<string, MongoAggExpr>();
  for (const [operator, group] of Object.entries(update)) {
    for (const [field, value] of Object.entries(group)) {
      values.set(field, updatedValue(operator, field, value));
    }
  }
  return values;
}

/** How the pipeline tells a document MongoDB inserts from one it matched, and the filter that this needs. */
interface InsertSign {
  readonly filter: MongoFilterExpr;
  readonly inserting: MongoAggExpr;
  readonly removed?: Readonly<Record<string, MongoAggExpr>>;
}

/**
 * While MongoDB inserts, the document holds only what it copies from the filter. Three signs follow from that:
 * - The filter does not name `_id`: the document has none.
 * - The filter is one equality on `_id`, and the model requires another field: the document holds nothing but its `_id`. The filter stays as it is, because MongoDB retries a refused insert itself only for a filter that is nothing but the unique key. A stored document that holds nothing but its `_id` counts as new, too. Nothing may add an equality to it on the way to the server: MongoDB would copy that field too, and the insert would be taken for a match.
 * - Otherwise the filter gets two conditions on a reserved field. MongoDB copies the `null` of the first into the document it inserts. The second keeps out every stored document that has the field, so its presence always means an insert.
 */
function insertSign(filter: MongoFilterExpr, requiresMoreThanId: boolean): InsertSign {
  const missing = (field: string) => hasType(MongoAggFieldRef.of(field), 'missing');
  if (!namesDocumentId(filter)) return { filter, inserting: missing(DOCUMENT_ID) };
  if (requiresMoreThanId && isDocumentIdEquality(filter)) {
    const fields = MongoAggOperator.of('$objectToArray', MongoAggFieldRef.of('$ROOT'));
    return { filter, inserting: equal(MongoAggOperator.size(fields), MongoAggLiteral.of(1)) };
  }
  return {
    filter: MongoAndExpr.of([
      filter,
      MongoFieldFilter.eq(UPSERT_INSERTING_FIELD, null),
      MongoExistsExpr.notExists(UPSERT_INSERTING_FIELD),
    ]),
    inserting: not(missing(UPSERT_INSERTING_FIELD)),
    removed: { [UPSERT_INSERTING_FIELD]: REMOVE },
  };
}

/** The filter and update pipeline of an upsert that stores `create` when it inserts and applies `update` when a document matches. MongoDB runs the same pipeline for both. */
export function upsertPipeline(input: {
  readonly filter: MongoFilterExpr;
  readonly update: Readonly<Record<string, Readonly<Record<string, MongoValue>>>>;
  readonly create: Readonly<Record<string, MongoValue>>;
  readonly requiresMoreThanId: boolean;
}): { readonly filter: MongoFilterExpr; readonly update: ReadonlyArray<MongoUpdatePipelineStage> } {
  const { create } = input;
  const { filter, inserting, removed } = insertSign(input.filter, input.requiresMoreThanId);
  const updated = updatedValues(input.update);
  const fields = Object.fromEntries(
    [...new Set([...Object.keys(create), ...updated.keys()])].map((field) => {
      const current = MongoAggFieldRef.of(field);
      const created = Object.hasOwn(create, field) ? create[field] : undefined;
      return [
        field,
        MongoAggCond.of(
          inserting,
          created === undefined ? current : MongoAggLiteral.of(created),
          updated.get(field) ?? current,
        ),
      ];
    }),
  );
  return { filter, update: [new MongoAddFieldsStage({ ...fields, ...removed })] };
}
