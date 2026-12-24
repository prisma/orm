import { DOCUMENT_ID } from '@internal/mongo-contract';
import { UPSERT_INSERTING_FIELD } from '@internal/mongo-contract/reserved-names';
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
  MongoFieldFilter,
  type MongoFilterExpr,
  type MongoUpdatePipelineStage,
} from '@internal/mongo-query-ast/execution';
import { MongoParamRef, type MongoValue } from '@internal/mongo-value';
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

/** `expr` read as `fallback` while it is absent or `null`. */
function orWhenAbsent(expr: MongoAggExpr, fallback: unknown): MongoAggExpr {
  return MongoAggOperator.of('$ifNull', [expr, MongoAggLiteral.of(fallback)]);
}

/** Binds `value` once, so it is sent and encoded once however often `use` refers to it. */
function withValue(value: MongoValue, use: (bound: MongoAggExpr) => MongoAggExpr): MongoAggExpr {
  return MongoAggLet.of({ value: MongoAggLiteral.of(value) }, use(MongoAggFieldRef.of('$value')));
}

/**
 * `$inc` and `$mul`. Where those fail, `$add` and `$multiply` answer with another type: a double, rounded, for an integer past the 64-bit range, and a date for a stored date. Converting a text that is not a number makes the server refuse the update instead.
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
      { result: compute(orWhenAbsent(current, 0), value) },
      MongoAggCond.of(
        either(
          hasType(result, 'date'),
          both(
            hasType(result, 'double'),
            not(hasType(current, 'double')),
            not(hasType(value, 'double')),
          ),
        ),
        MongoAggOperator.of(
          '$toLong',
          MongoAggOperator.concat(
            MongoAggLiteral.of(`upsert: the result of ${operator} on "${field}" is out of range: `),
            MongoAggOperator.of('$toString', result),
          ),
        ),
        result,
      ),
    ),
  );
}

function unlessAbsent(field: string, expr: MongoAggExpr): MongoAggExpr {
  const current = MongoAggFieldRef.of(field);
  return MongoAggCond.of(isAbsentOrNull(current), current, expr);
}

function popped(field: string, end: unknown): MongoAggExpr {
  const list = MongoAggFieldRef.of(field);
  const size = MongoAggOperator.size(list);
  return unlessAbsent(
    field,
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
    orWhenAbsent(MongoAggFieldRef.of(field), []),
    MongoAggLiteral.of([value]),
  ]);
}

function addedToSet(field: string, value: MongoValue): MongoAggExpr {
  const list = orWhenAbsent(MongoAggFieldRef.of(field), []);
  return withValue([value], (added) =>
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

function refuseOperand(method: string, field: string, reason: string): never {
  throw ormError(
    'ORM.OPERATION_UNSUPPORTED',
    `upsert() cannot apply ${method} to "${field}": ${reason}. Use updateFirst for this change, or set the whole field.`,
    { meta: { method: 'upsert', field } },
  );
}

function refuseOperators(method: string, field: string, value: MongoValue): void {
  if (hasOperatorKey(plainValueOf(value))) {
    refuseOperand(method, field, 'its value has a key that starts with "$", a MongoDB operator');
  }
}

function refusePattern(field: string, value: MongoValue): void {
  if (plainValueOf(value) instanceof RegExp) {
    refuseOperand('pull', field, 'it cannot match a regular expression');
  }
}

/** A member of a list item compared as a MongoDB query compares it: `null` also matches an absent member, and any value matches a list that contains it. */
function memberMatches(member: MongoAggExpr, value: MongoValue): MongoAggExpr {
  const isListWith = (item: MongoAggExpr) =>
    both(MongoAggOperator.of('$isArray', member), MongoAggOperator.of('$in', [item, member]));
  if (value === null) return either(isAbsentOrNull(member), isListWith(MongoAggLiteral.of(null)));
  return withValue(value, (bound) => either(equal(member, bound), isListWith(bound)));
}

function pullMatch(field: string, item: MongoAggExpr, value: MongoValue): MongoAggExpr {
  refuseOperators('pull', field, value);
  refusePattern(field, value);
  if (!isPlainDocument(plainValueOf(value))) return equal(item, MongoAggLiteral.of(value));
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
      return memberMatches(MongoAggFieldRef.of(`$item.${key}`), member);
    }),
  );
}

function pulled(field: string, value: MongoValue): MongoAggExpr {
  return unlessAbsent(
    field,
    MongoAggArrayFilter.of(
      MongoAggFieldRef.of(field),
      not(pullMatch(field, MongoAggFieldRef.of('$item'), value)),
      'item',
    ),
  );
}

/** What the update operator leaves in the field of a matched document. A stored `null` reads as absent, where the operator itself fails. */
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
      if (values.has(field)) {
        throw ormError(
          'ORM.OPERATION_UNSUPPORTED',
          `upsert() cannot apply two operations to "${field}" in one update.`,
          { meta: { method: 'upsert', field } },
        );
      }
      values.set(field, updatedValue(operator, field, value));
    }
  }
  return values;
}

/**
 * The filter and update pipeline of an upsert that stores `create` when it inserts and applies `update` when a document matches. MongoDB runs the same pipeline for both, on an insert over a document that holds only what it copies from the filter. That document has no `_id` unless the filter names it; then a reserved field, which the pipeline removes, tells the two apart.
 */
export function upsertPipeline(input: {
  readonly filter: MongoFilterExpr;
  readonly update: Readonly<Record<string, Readonly<Record<string, MongoValue>>>>;
  readonly create: Readonly<Record<string, MongoValue>>;
}): { readonly filter: MongoFilterExpr; readonly update: ReadonlyArray<MongoUpdatePipelineStage> } {
  const { filter, create } = input;
  const marked = namesDocumentId(filter);
  const missing = (field: string) => hasType(MongoAggFieldRef.of(field), 'missing');
  const inserting = marked ? not(missing(UPSERT_INSERTING_FIELD)) : missing(DOCUMENT_ID);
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
  return marked
    ? {
        filter: MongoAndExpr.of([filter, MongoFieldFilter.eq(UPSERT_INSERTING_FIELD, null)]),
        update: [new MongoAddFieldsStage({ ...fields, [UPSERT_INSERTING_FIELD]: REMOVE })],
      }
    : { filter, update: [new MongoAddFieldsStage(fields)] };
}
