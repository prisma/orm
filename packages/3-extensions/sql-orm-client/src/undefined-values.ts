import type { AnyExpression } from '@internal/sql-relational-core/ast';
import { isExpression } from '@internal/sql-relational-core/expression';
import { type BuiltinFunctions, isExpressionNode } from '@internal/sql-relational-core/functions';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { isRecord } from '@internal/utils/guards';
import { ormError } from './orm-errors';
import type { COMPARISON_METHODS_META } from './types';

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
  readonly relation?: string | undefined;
  /** Whether the filter is the `where` of a nested write, which has no `with`. */
  readonly nestedWrite?: boolean | undefined;
  /** The call that reads one row, when the filter is inside the callback of `first` or `firstOrThrow`. */
  readonly oneRow?: OneRowMethod | undefined;
}

export type OneRowMethod = 'first' | 'firstOrThrow';

/** Where a condition is written: the method that takes it, and the outer call around that method. */
export interface CallPlace {
  readonly method?: string | undefined;
  /** Set when the condition is inside the callback of `first` or `firstOrThrow`, which read one row. */
  readonly oneRow?: OneRowMethod | undefined;
  /** Whether the condition is in the `where` of a nested write, which has no `with`. */
  readonly nestedWrite?: boolean | undefined;
  /** The relation a relation filter is written on. */
  readonly relation?: string | undefined;
  /** Every relation filter from the outer filter's row to this one, outermost first. */
  readonly relationPath?: readonly RelationStep[] | undefined;
}

export interface RelationStep {
  readonly relation: string;
  readonly method: RelationFilterMethod;
}

/** The relation condition at the outer filter's row, with `inner` as the innermost filter: `row.posts.some((r1) => r1.comments.some(inner))`. */
function relationCondition(
  root: RelationStep,
  nested: readonly RelationStep[],
  inner: string,
): string {
  const argument = nested.reduceRight(
    (innerArgument, { relation, method }, index) =>
      `(r${index + 1}) => r${index + 1}.${relation}.${method}(${innerArgument})`,
    inner,
  );
  return `row.${root.relation}.${root.method}(${argument})`;
}

/** The texts the advice inserts: the missing value as a sentence names it (`prose`) and as example code does (`code`), and an example filter on it, as `where` takes it (`filter`) and as a relation method such as `some` takes it (`relationFilter`). */
interface AdviceExample {
  readonly prose: string;
  readonly code: string;
  readonly filter: string;
  readonly relationFilter: string;
}

/** The one text, for every kind of filter, of what to do when a value may be missing. */
function missingValueAdvice(place: CallPlace, example: AdviceExample): string {
  const { method, oneRow, nestedWrite } = place;
  const { prose, code, filter, relationFilter } = example;
  if (oneRow !== undefined) {
    return `Check ${prose} before the query: without it, ${oneRow} could return any row.`;
  }
  const [root, ...nested] =
    place.relationPath ??
    (method === 'some' || method === 'every' || method === 'none' || method === 'count'
      ? [{ relation: place.relation ?? 'relation', method }]
      : []);
  const required = `If ${prose} is required, check it before the query.`;
  if (root === undefined) {
    return nestedWrite === true
      ? `${required} If the filter is optional, call where only when there is a value, as in ${code} !== undefined ? rows.where(${filter}).deleteAll() : rows.deleteAll(), which writes every related row when there is no value; return [] in its place to write none.`
      : `${required} If the filter is optional, write .with((q) => ${code} !== undefined && q.where(${filter})), which matches more rows when there is no value.`;
  }
  const condition = relationCondition(root, nested, relationFilter);
  if (nestedWrite === true) {
    return `${required} If the filter is optional, call where only when there is a value, as in ${code} !== undefined ? rows.where((row) => ${condition}).deleteAll() : rows.deleteAll(), which writes every related row when there is no value; return [] in its place to write none.`;
  }
  if (root.method === 'count') {
    return `${required} If the filter is optional, put the whole order inside with: .with((q) => ${code} !== undefined && q.orderBy((row) => ${condition}.desc())).`;
  }
  return `${required} If the filter is optional, put the whole relation condition inside with: .with((q) => ${code} !== undefined && q.where((row) => ${condition})).`;
}

const passNull = 'To match rows that have no value, pass null.';

function filterAdvice(place: FilterPlace, field: string): string {
  const { method } = place;
  if (method === 'whereUnique' || method === 'connect' || method === 'disconnect') {
    return `Check ${field} before the call: ${method} names one row by its values. Leave the field out if it is not one of them.`;
  }
  const oneRow = method === 'first' || method === 'firstOrThrow' ? method : place.oneRow;
  const advice = missingValueAdvice(
    { ...place, oneRow },
    { prose: field, code: field, filter: `{ ${field} }`, relationFilter: `{ ${field} }` },
  );
  return `${advice} ${passNull}`;
}

function argumentAdvice(filter: unknown, { method, nestedWrite, relation }: FilterPlace): string {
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
        nextActions: [{ kind: 'user-choice', label: argumentAdvice(filter, place) }],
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
      nextActions: [{ kind: 'user-choice', label: filterAdvice(place, field) }],
      meta: { ...meta, field, problem: 'undefined-filter-value' },
    },
  );
}

export interface ComparisonPlace extends CallPlace {
  readonly model?: string | undefined;
  readonly field?: string | undefined;
  /** The aggregate a `having` comparison is on, as written, such as `count()` or `sum(views)`. */
  readonly aggregate?: string | undefined;
}

const nestedWriteCollections = new WeakSet<object>();

/** Marks a collection as the related rows of a nested write, so its filters print advice that does not use `with`. */
export function markNestedWrite(collection: object): void {
  nestedWriteCollections.add(collection);
}

export function isNestedWrite(collection: object): boolean {
  return nestedWriteCollections.has(collection);
}

/** Whether each function in `fns` compares its operands; a new built-in fails the type check until it is listed. */
const builtinComparisons = {
  eq: true,
  ne: true,
  gt: true,
  gte: true,
  lt: true,
  lte: true,
  in: true,
  notIn: true,
  and: false,
  or: false,
  exists: false,
  notExists: false,
  raw: false,
} as const satisfies Record<
  keyof BuiltinFunctions<Record<string, { readonly input: unknown }>>,
  boolean
>;

/** The comparisons of `fns`, whose operands are checked for `undefined`. */
export function isBuiltinComparison(name: string): boolean {
  return Object.hasOwn(builtinComparisons, name) && Reflect.get(builtinComparisons, name) === true;
}

/** Whether each method of a field compares it with a value; a new method fails the type check until it is listed. */
const fieldComparisons = {
  eq: true,
  neq: true,
  gt: true,
  gte: true,
  lt: true,
  lte: true,
  in: true,
  notIn: true,
  like: true,
  asc: false,
  desc: false,
  isNull: false,
  isNotNull: false,
} as const satisfies Record<keyof typeof COMPARISON_METHODS_META, boolean>;

function isComparison(operator: string): boolean {
  return (
    isBuiltinComparison(operator) ||
    (Object.hasOwn(fieldComparisons, operator) &&
      Reflect.get(fieldComparisons, operator) === true) ||
    operator === 'ilike'
  );
}

function operandSubject({ model, field, aggregate }: ComparisonPlace, operator: string): string {
  if (aggregate !== undefined) {
    return `Cannot compare ${aggregate}${model === undefined ? '' : ` of ${model}`} with ${operator}`;
  }
  if (field !== undefined) {
    return `Cannot compare ${model === undefined ? field : `${model}.${field}`} with ${operator}`;
  }
  return model === undefined
    ? `Cannot call fns.${operator}`
    : `Cannot filter ${model} with fns.${operator}`;
}

function operandAdvice(operator: string, place: ComparisonPlace): string {
  const { field, method } = place;
  if (method === 'having') {
    return 'Check the value before the query, and call having only when there is one.';
  }
  if (!isComparison(operator)) {
    return 'Check the value before the query, or leave the call out when there is no value.';
  }
  const passNullTo =
    field === undefined
      ? 'To compare with no value, pass null to fns.eq or fns.ne.'
      : 'To compare with no value, pass null to eq or neq.';
  const oneRow = method === 'first' || method === 'firstOrThrow' ? method : place.oneRow;
  const advice = missingValueAdvice(
    { ...place, oneRow },
    field === undefined
      ? {
          prose: 'the value',
          code: 'value',
          filter: `(row, { fns }) => fns.${operator}(row.field, value)`,
          relationFilter: `(r, { fns }) => fns.${operator}(r.field, value)`,
        }
      : {
          prose: 'the value',
          code: 'value',
          filter: `(row) => row.${field}.${operator}(value)`,
          relationFilter: `(r) => r.${field}.${operator}(value)`,
        },
  );
  return `${advice} ${passNullTo}`;
}

function undefinedOperand(operator: string, place: ComparisonPlace, item?: number): Error {
  const { model, field, method, aggregate } = place;
  const listItem = item !== undefined;
  const onOneSide = field !== undefined || aggregate !== undefined;
  return ormError(
    'ORM.ARGUMENT_INVALID',
    `${operandSubject(place, operator)}: ${listItem ? `item ${item} of the list is undefined` : onOneSide ? 'the value is undefined' : 'an operand is undefined'}`,
    {
      why: listItem
        ? 'An undefined item has no value to compare with, so the list would not say which rows were meant.'
        : 'A comparison with undefined would match no row, or rows the filter does not name.',
      nextActions: [
        {
          kind: 'user-choice',
          label: listItem
            ? 'Remove undefined items before the call, as in values.filter((v) => v !== undefined).'
            : operandAdvice(operator, place),
        },
      ],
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

/** Wraps a field's comparison method so that it refuses an `undefined` operand; other methods, such as `asc` or `isNull`, are returned as they are. */
export function operandChecked<Method extends (...args: never[]) => unknown>(
  name: string,
  method: Method,
  place: ComparisonPlace,
): Method {
  if (!isComparison(name)) return method;
  return blindCast<Method, 'the wrapper takes and returns what the method does'>(
    (...args: Parameters<Method>) => {
      assertOperand(args[0], name, place);
      return method(...args);
    },
  );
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

function returnedConditionAdvice(
  place: CallPlace & { readonly method: ConditionCallbackMethod },
): string {
  const returnOne = 'Return a condition from the function.';
  const { method } = place;
  if (method === 'having') return `${returnOne} Call having only when there is a condition.`;
  const oneRow = method === 'first' || method === 'firstOrThrow' ? method : place.oneRow;
  const advice = missingValueAdvice(
    { ...place, oneRow },
    {
      prose: 'the value',
      code: 'value',
      filter: '(row) => row.field.eq(value)',
      relationFilter: '(r) => r.field.eq(value)',
    },
  );
  const readFirst =
    method === 'first' || method === 'firstOrThrow'
      ? ` To read the first row, call ${method}() without an argument.`
      : '';
  return `${returnOne} ${advice}${readFirst}`;
}

/** Refuses what a filter callback returned when it is not a condition. */
export function assertReturnedCondition(
  value: unknown,
  place: CallPlace & { readonly model: string; readonly method: ConditionCallbackMethod },
): void {
  const { model, method } = place;
  if (isCondition(value)) return;
  throw ormError(
    'ORM.ARGUMENT_INVALID',
    `Cannot filter ${model}: the function given to ${method} returned ${describeGiven(value)}, not a condition`,
    {
      why: 'A function that returns no condition would add none, and the query would match rows it was meant to leave out.',
      nextActions: [{ kind: 'user-choice', label: returnedConditionAdvice(place) }],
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
      nextActions: [
        {
          kind: 'user-choice',
          label:
            method === 'not'
              ? 'Call not only when there is a condition.'
              : `Add an optional part only when there is a value: ${method}(...(value !== undefined ? [row.field.eq(value)] : [])).`,
        },
      ],
      meta: { method, problem: 'not-a-condition' },
    },
  );
}

/** Refuses an argument of a contributed collection method that was passed as `undefined`. */
export function assertArgumentsGiven(
  args: readonly unknown[],
  { model, method }: { readonly model: string; readonly method: string },
): void {
  const argument = args.indexOf(undefined);
  if (argument === -1) return;
  throw ormError(
    'ORM.ARGUMENT_INVALID',
    `Cannot call ${method} on ${model}: argument ${argument} is undefined`,
    {
      why: 'A contributed method builds its own condition, and an undefined argument would drop it or match rows the call does not name.',
      nextActions: [
        {
          kind: 'user-choice',
          label: `Leave an optional argument out instead of passing undefined. If the value is required, check it before the call. If the whole call is optional, write .with((q) => value !== undefined && q.using.${method}(value)), which matches more rows when there is no value.`,
        },
      ],
      meta: { model, method, argument, problem: 'undefined-argument' },
    },
  );
}
