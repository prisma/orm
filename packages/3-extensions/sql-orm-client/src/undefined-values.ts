import type { AnyExpression } from '@internal/sql-relational-core/ast';
import { isExpression } from '@internal/sql-relational-core/expression';
import { isExpressionNode } from '@internal/sql-relational-core/functions';
import { ifDefined } from '@internal/utils/defined';
import { isRecord } from '@internal/utils/guards';
import { ormError } from './orm-errors';

export type FilterMethod =
  | 'where'
  | 'first'
  | 'firstOrThrow'
  | 'whereUnique'
  | 'connect'
  | 'disconnect'
  | RelationFilterMethod;

export type RelationFilterMethod = 'some' | 'every' | 'none' | 'count';

export interface FilterPlace {
  readonly model: string;
  readonly method: FilterMethod;
  /** The relation the filter is written on: one filtered by a relation filter, or one whose rows a nested write changes. */
  readonly relation?: string;
  /** Whether the filter is the `where` of a nested write, which has no `with`. */
  readonly nestedWrite?: boolean;
}

const checkFirst = (field: string) => `If ${field} is required, check it before the query.`;
const passNull = 'To match rows that have no value, pass null.';

function filterFix(
  { method, nestedWrite, relation = 'relation' }: FilterPlace,
  field: string,
): string {
  switch (method) {
    case 'where':
      if (nestedWrite) {
        return `${checkFirst(field)} If the filter is optional, call where only when there is a value, as in ${field} !== undefined ? rows.where({ ${field} }).deleteAll() : rows.deleteAll(), which writes every related row when there is no value; return [] in its place to write none. ${passNull}`;
      }
      return `${checkFirst(field)} If the filter is optional, write .with((q) => ${field} !== undefined && q.where({ ${field} })), which matches more rows when there is no value. ${passNull}`;
    case 'some':
    case 'every':
    case 'none':
      return `${checkFirst(field)} If the filter is optional, put the whole relation condition inside with: .with((q) => ${field} !== undefined && q.where((row) => row.${relation}.${method}({ ${field} }))). ${passNull}`;
    case 'count':
      return `${checkFirst(field)} If the filter is optional, put the whole order inside with: .with((q) => ${field} !== undefined && q.orderBy((row) => row.${relation}.count({ ${field} }).desc())). ${passNull}`;
    case 'first':
    case 'firstOrThrow':
      return `Check ${field} before the query: without it, ${method} could return any row. ${passNull}`;
    case 'whereUnique':
    case 'connect':
    case 'disconnect':
      return `Check ${field} before the call: ${method} names one row by its values. Leave the field out if it is not one of them.`;
  }
}

function argumentFix(filter: unknown, { method, nestedWrite, relation }: FilterPlace): string {
  if (isPromise(filter)) return 'Await the promise, and pass its result.';
  if (method === 'connect' || method === 'disconnect') {
    return `Pass an object with the values of a key, as in ${method === 'connect' ? 'connect({ id: 1 })' : 'disconnect([{ id: 1 }])'}, and check it before the call if it may be missing.`;
  }
  if (Array.isArray(filter))
    return 'Pass one object. For several conditions, use or(…) in a callback.';
  if (filter !== undefined && filter !== null) return 'Pass an object or a function.';
  const given = 'Pass an object or a function, and check it before the call if it may be missing.';
  if (relation !== undefined) {
    return method === 'every'
      ? given
      : `${given} For any related row, call ${method}() without an argument.`;
  }
  if (method === 'first' || method === 'firstOrThrow') {
    return `${given} To read the first row, call ${method}() without an argument.`;
  }
  return method === 'where' && !nestedWrite
    ? `${given} If the filter is optional, write .with((q) => filter != null && q.where(filter)), which matches more rows when there is no filter.`
    : given;
}

export function isPromise(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    'then' in value &&
    typeof value.then === 'function'
  );
}

export function isFilterObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return (
    isRecord(value) &&
    !isPromise(value) &&
    !(value instanceof Map || value instanceof Set || value instanceof Date)
  );
}

export function describeGiven(value: unknown): string {
  if (value === null || value === undefined) return String(value);
  if (typeof value === 'string') return value === '' ? 'an empty string' : 'a string';
  if (Array.isArray(value)) return 'an array';
  if (isPromise(value)) return 'a promise';
  if (value instanceof Map || value instanceof Set || value instanceof Date) {
    return `a ${value.constructor.name}`;
  }
  return typeof value === 'object' ? 'an object' : String(value);
}

/** Refuses a filter object that has a field whose value is `undefined`, and anything that is not a filter object. */
export function assertFilter(
  filter: unknown,
  place: FilterPlace,
): asserts filter is Readonly<Record<string, unknown>> {
  const { model, method, relation } = place;
  const meta = { model, method, ...ifDefined('relation', relation) };
  if (!isFilterObject(filter)) {
    throw ormError(
      'ORM.ARGUMENT_INVALID',
      `Cannot filter ${model}: ${method} was given ${describeGiven(filter)}, not a filter`,
      {
        why: 'An argument that is not a filter would add no condition, and the query would match rows it was meant to leave out.',
        fix: argumentFix(filter, place),
        meta: {
          ...meta,
          problem: filter === undefined ? 'undefined-filter-value' : 'not-a-filter',
        },
      },
    );
  }
  const field = Object.keys(filter).find((name) => filter[name] === undefined);
  if (field === undefined) return;
  throw ormError(
    'ORM.ARGUMENT_INVALID',
    `Cannot filter ${model} on ${field}: its value is undefined`,
    {
      why: 'Leaving the field out would match rows the filter does not name.',
      fix: filterFix(place, field),
      meta: { ...meta, field, problem: 'undefined-filter-value' },
    },
  );
}

export interface ComparisonPlace {
  readonly model?: string | undefined;
  readonly field?: string | undefined;
  readonly method?: string | undefined;
  /** Whether the comparison is in the `where` of a nested write, which has no `with`. */
  readonly nestedWrite?: boolean | undefined;
}

const nestedWriteCollections = new WeakSet<object>();

/** Marks a collection as the related rows of a nested write, so its filters print fixes that do not use `with`. */
export function markNestedWrite(collection: object): void {
  nestedWriteCollections.add(collection);
}

export function isNestedWrite(collection: object): boolean {
  return nestedWriteCollections.has(collection);
}

const COMPARISON_OPERATORS: ReadonlySet<string> = new Set([
  'eq',
  'neq',
  'ne',
  'gt',
  'gte',
  'lt',
  'lte',
  'like',
  'ilike',
  'in',
  'notIn',
]);

function operandSubject({ model, field }: ComparisonPlace, operator: string): string {
  if (field !== undefined) {
    return `Cannot compare ${model === undefined ? field : `${model}.${field}`} with ${operator}`;
  }
  return model === undefined
    ? `Cannot call fns.${operator}`
    : `Cannot filter ${model} with fns.${operator}`;
}

function operandFix(operator: string, { field, method, nestedWrite }: ComparisonPlace): string {
  if (method === 'having') {
    return 'Check the value before the query, and call having only when there is one.';
  }
  if (!COMPARISON_OPERATORS.has(operator)) {
    return 'Check the value before the query, or leave the call out when there is no value.';
  }
  const passNull =
    field === undefined
      ? 'To compare with no value, pass null to fns.eq or fns.ne.'
      : 'To compare with no value, pass null to eq or neq.';
  if (method === 'first' || method === 'firstOrThrow') {
    return `Check the value before the query: without the condition, ${method} could return any row. ${passNull}`;
  }
  const checkFirst = 'If the value is required, check it before the query.';
  if (isRelationFilterMethod(method)) {
    return `${checkFirst} ${optionalFilterAdvice(method, false)} ${passNull}`;
  }
  if (nestedWrite === true) {
    return `${checkFirst} ${optionalFilterAdvice('where', true)} ${passNull}`;
  }
  const comparison =
    field === undefined ? `fns.${operator}(row.field, value)` : `row.${field}.${operator}(value)`;
  return `If the value is required, check it before the query. If the filter is optional, write .with((q) => value !== undefined && q.where((row) => ${comparison})), which matches more rows when there is no value. ${passNull}`;
}

function undefinedOperand(operator: string, place: ComparisonPlace, item?: number): Error {
  const { model, field, method } = place;
  const listItem = item !== undefined;
  return ormError(
    'ORM.ARGUMENT_INVALID',
    `${operandSubject(place, operator)}: ${listItem ? `item ${item} of the list is undefined` : field === undefined ? 'an operand is undefined' : 'the value is undefined'}`,
    {
      why: listItem
        ? 'An undefined item has no value to compare with, so the list would not say which rows were meant.'
        : 'A comparison with undefined would match no row, or rows the filter does not name.',
      fix: listItem
        ? 'Remove undefined items before the call, as in values.filter((v) => v !== undefined).'
        : operandFix(operator, place),
      meta: {
        ...ifDefined('model', model),
        ...ifDefined('field', field),
        ...ifDefined('method', method),
        operator,
        ...ifDefined('item', item),
        problem: 'undefined-comparison-value',
      },
    },
  );
}

/** Refuses an `undefined` operand of a comparison, and an `undefined` item of a list operand. */
export function assertOperand(
  operand: unknown,
  operator: string,
  place: ComparisonPlace = {},
): void {
  if (operand === undefined) throw undefinedOperand(operator, place);
  if ((operator === 'in' || operator === 'notIn') && Array.isArray(operand)) {
    const item = Array.from<unknown>(operand).indexOf(undefined);
    if (item !== -1) throw undefinedOperand(operator, place, item);
  }
}

/** Refuses an operation whose expression binds a parameter that is `undefined`: an operand that was `undefined`, as an option left out binds no parameter. */
export function assertBoundOperands(
  expression: AnyExpression,
  operator: string,
  place: ComparisonPlace,
): void {
  const unbound = expression
    .collectParamRefs()
    .some((ref) => ref.kind === 'param-ref' && ref.value === undefined);
  if (unbound) throw undefinedOperand(operator, place);
}

function isCondition(value: unknown): boolean {
  return (
    isExpressionNode(value) ||
    isExpression(value) ||
    (typeof value === 'object' &&
      value !== null &&
      'toWhereExpr' in value &&
      typeof value.toWhereExpr === 'function')
  );
}

export type ConditionCallbackMethod =
  | 'where'
  | 'first'
  | 'firstOrThrow'
  | 'having'
  | RelationFilterMethod;

function isRelationFilterMethod(method: string | undefined): method is RelationFilterMethod {
  return method === 'some' || method === 'every' || method === 'none' || method === 'count';
}

/** What to write for an optional filter in a `where` (in a nested write when `nestedWrite`) or a relation filter. */
function optionalFilterAdvice(
  method: 'where' | RelationFilterMethod,
  nestedWrite: boolean,
): string {
  switch (method) {
    case 'where':
      return nestedWrite
        ? 'If the filter is optional, call where only when there is a value, as in value !== undefined ? rows.where((row) => row.field.eq(value)).deleteAll() : rows.deleteAll(), which writes every related row when there is no value; return [] in its place to write none.'
        : 'If the filter is optional, put the test around the where: .with((q) => value !== undefined && q.where((row) => row.field.eq(value))), which matches more rows when there is no value.';
    case 'some':
    case 'every':
    case 'none':
      return `If the filter is optional, put the whole relation condition inside with: .with((q) => value !== undefined && q.where((row) => row.relation.${method}((r) => r.field.eq(value)))).`;
    case 'count':
      return 'If the filter is optional, put the whole order inside with: .with((q) => value !== undefined && q.orderBy((row) => row.relation.count((r) => r.field.eq(value)).desc())).';
  }
}

function returnedConditionFix(method: ConditionCallbackMethod, nestedWrite: boolean): string {
  const returnOne = 'Return a condition from the function.';
  switch (method) {
    case 'first':
    case 'firstOrThrow':
      return `${returnOne} If its value may be missing, check it before the query: without a condition, ${method} could return any row. To read the first row, call ${method}() without an argument.`;
    case 'having':
      return `${returnOne} Call having only when there is a condition.`;
    default:
      return `${returnOne} ${optionalFilterAdvice(method, nestedWrite)}`;
  }
}

/** Refuses what a filter callback returned when it is not a condition. */
export function assertReturnedCondition(
  value: unknown,
  {
    model,
    method,
    nestedWrite = false,
  }: {
    readonly model: string;
    readonly method: ConditionCallbackMethod;
    readonly nestedWrite?: boolean;
  },
): void {
  if (isCondition(value)) return;
  throw ormError(
    'ORM.ARGUMENT_INVALID',
    `Cannot filter ${model}: the function given to ${method} returned ${describeGiven(value)}, not a condition`,
    {
      why: 'A function that returns no condition would add none, and the query would match rows it was meant to leave out.',
      fix: returnedConditionFix(method, nestedWrite),
      meta: { model, method, problem: 'not-a-condition' },
    },
  );
}

/** Refuses a part of `and`, `or` or `not` that is not a condition. */
export function assertConditionPart(value: unknown, method: 'and' | 'or' | 'not'): void {
  if (isCondition(value)) return;
  throw ormError(
    'ORM.ARGUMENT_INVALID',
    `${method}() takes conditions, and was given ${describeGiven(value)}`,
    {
      why: `A part that is not a condition would change what ${method}() matches.`,
      fix:
        method === 'not'
          ? 'Call not only when there is a condition.'
          : `Add an optional part only when there is a value: ${method}(...(value !== undefined ? [row.field.eq(value)] : [])).`,
      meta: { method, problem: 'not-a-condition' },
    },
  );
}
