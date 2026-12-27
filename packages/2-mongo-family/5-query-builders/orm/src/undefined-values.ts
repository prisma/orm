import { isPlainRecord } from '@internal/contract/is-plain-record';
import { MongoParamRef } from '@internal/mongo-value';
import { ifDefined } from '@internal/utils/defined';
import { ormError } from './orm-errors';

/** Where an `undefined` was found inside a value: the dotted path to it, and the index when it is an item of a list. */
export interface UndefinedAt {
  readonly path: string;
  readonly item?: number;
}

/** A value as it will be sent: the value a `MongoParamRef` wraps, or the value itself. */
function sentValue(value: unknown): unknown {
  return value instanceof MongoParamRef ? value.value : value;
}

function childPath(path: string, key: string | number): string {
  return path === '' ? String(key) : `${path}.${key}`;
}

/** The first `undefined` inside `value`, looking through plain objects, arrays and parameters, or `undefined` when there is none. */
export function undefinedInside(given: unknown, path: string): UndefinedAt | undefined {
  const value = sentValue(given);
  if (value === undefined) return { path };
  if (Array.isArray(value)) return undefinedItem(value, path, undefinedInside);
  if (!isPlainRecord(value)) return undefined;
  for (const key of Object.keys(value)) {
    const found = undefinedInside(value[key], childPath(path, key));
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The first `undefined` item of `list`, or the first `undefined` that `inside` finds in an item. */
export function undefinedItem(
  list: readonly unknown[],
  path: string,
  inside: (item: unknown, path: string) => UndefinedAt | undefined,
): UndefinedAt | undefined {
  for (const [index, item] of list.entries()) {
    if (sentValue(item) === undefined) return { path, item: index };
    const found = inside(item, childPath(path, index));
    if (found !== undefined) return found;
  }
  return undefined;
}

/** Operators whose operand is a document of operators, not a value to compare. */
const OPERATOR_DOCUMENT_OPERATORS: ReadonlySet<string> = new Set(['$elemMatch', '$not']);

const LOGICAL_OPERATORS: ReadonlySet<string> = new Set(['$and', '$or', '$nor']);

function isOperatorKeyed(value: unknown): value is Readonly<Record<string, unknown>> {
  return (
    isPlainRecord(value) &&
    Object.keys(value).length > 0 &&
    Object.keys(value).every((key) => key.startsWith('$'))
  );
}

/**
 * The first `undefined` in a document of predicates, such as the operand of `$elemMatch` or `$not`. A key that starts with `$` is an operator: `$and`, `$or` and `$nor` take a list of such documents, and any other operator takes its operand as `undefinedInScalarOperand` reads it. Any other key names a field of the matched item: its value is a document of operators, or a value compared with it as `$eq` compares, looked at only at its top level and in the items of a list.
 */
function undefinedInOperatorDocument(
  document: Readonly<Record<string, unknown>>,
  path: string,
): UndefinedAt | undefined {
  for (const key of Object.keys(document)) {
    const keyPath = childPath(path, key);
    const given = document[key];
    const value = sentValue(given);
    if (value === undefined) return { path: keyPath };
    const found = !key.startsWith('$')
      ? isOperatorKeyed(value)
        ? undefinedInOperatorDocument(value, keyPath)
        : undefinedInScalarOperand('$eq', given, keyPath)
      : LOGICAL_OPERATORS.has(key) && Array.isArray(value)
        ? undefinedItem(value, keyPath, (item, itemPath) => {
            const sent = sentValue(item);
            return isPlainRecord(sent) ? undefinedInOperatorDocument(sent, itemPath) : undefined;
          })
        : undefinedInScalarOperand(key, given, keyPath);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * The first `undefined` in the operand of `operator` on a scalar field. A value compared with the field, a `Json` value among them, is looked at only at its top level and in the items of a list. The operator decides what is an operator document: the operand of `$elemMatch` or `$not`, and an `{ $elemMatch: … }` item of `$all`, are looked into operator by operator.
 */
export function undefinedInScalarOperand(
  operator: string,
  given: unknown,
  path: string,
): UndefinedAt | undefined {
  const value = sentValue(given);
  if (value === undefined) return { path };
  if (OPERATOR_DOCUMENT_OPERATORS.has(operator) && isPlainRecord(value)) {
    return undefinedInOperatorDocument(value, path);
  }
  if (!Array.isArray(value)) return undefined;
  return undefinedItem(value, path, (item, itemPath) => {
    const sent = sentValue(item);
    return operator === '$all' && isPlainRecord(sent) && Object.hasOwn(sent, '$elemMatch')
      ? undefinedInOperatorDocument(sent, itemPath)
      : undefined;
  });
}

function isPromise(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    'then' in value &&
    typeof value.then === 'function'
  );
}

function describeGiven(value: unknown): string {
  if (value === null || value === undefined) return String(value);
  if (typeof value === 'string') return value === '' ? 'an empty string' : 'a string';
  if (Array.isArray(value)) return 'an array';
  if (isPromise(value)) return 'a promise';
  if (typeof value === 'function') return 'a function';
  if (value instanceof Map || value instanceof Set || value instanceof Date) {
    return `a ${value.constructor.name}`;
  }
  return typeof value === 'object' ? 'an object' : String(value);
}

function argumentAdvice(filter: unknown): string {
  if (isPromise(filter)) return 'Await the promise, and pass its result.';
  if (typeof filter === 'function') {
    return 'MongoDB filters are objects or filter expressions, not callbacks: pass { field: value } or a MongoFieldFilter.';
  }
  if (Array.isArray(filter)) {
    return 'Pass one object. For several conditions, pass MongoOrExpr.of([...]) or MongoAndExpr.of([...]).';
  }
  if (filter !== undefined && filter !== null) return 'Pass an object or a filter expression.';
  return 'Pass an object or a filter expression, and check it before the call if it may be missing. If the filter is optional, write .with((q) => filter != null && q.where(filter)), which matches more documents when there is no filter.';
}

/** Refuses an argument of the object form of `where` that is not an object of field values. */
export function assertWhereObject(
  filter: unknown,
  model: string,
): asserts filter is Readonly<Record<string, unknown>> {
  const isFilterObject =
    typeof filter === 'object' &&
    filter !== null &&
    !Array.isArray(filter) &&
    !isPromise(filter) &&
    !(filter instanceof Map || filter instanceof Set || filter instanceof Date);
  if (isFilterObject) return;
  throw ormError(
    'ORM.ARGUMENT_INVALID',
    `Cannot filter ${model}: where was given ${describeGiven(filter)}, not a filter`,
    {
      why: 'An argument that is not a filter would add no condition, and the query would match documents it was meant to leave out.',
      nextActions: [{ kind: 'user-choice', label: argumentAdvice(filter) }],
      meta: {
        model,
        method: 'where',
        problem: filter === undefined ? 'undefined-filter-value' : 'not-a-filter',
      },
    },
  );
}

const removeUndefinedItems =
  'Remove undefined items before the call, as in values.filter((v) => v !== undefined).';

/** Refuses an `undefined` found in the object form of `where`, at `at`. */
export function undefinedFilterValue(model: string, at: UndefinedAt): Error {
  const { path, item } = at;
  const meta = {
    model,
    method: 'where',
    field: path,
    ...ifDefined('item', item),
    problem: 'undefined-filter-value',
  };
  if (item !== undefined) {
    return ormError(
      'ORM.ARGUMENT_INVALID',
      `Cannot filter ${model} on ${path}: item ${item} of the list is undefined`,
      {
        why: 'An undefined item has no value to compare with, so the list would not say which documents were meant.',
        nextActions: [{ kind: 'user-choice', label: removeUndefinedItems }],
        meta,
      },
    );
  }
  if (path.includes('.')) {
    return ormError(
      'ORM.ARGUMENT_INVALID',
      `Cannot filter ${model} on ${path}: its value is undefined`,
      {
        why: 'An embedded document is compared whole, so leaving the key out would compare a different document.',
        nextActions: [
          {
            kind: 'user-choice',
            label: `Check ${path} before the query. To match an embedded document that does not have the key, leave the key out; to match one that stores null, pass null.`,
          },
        ],
        meta,
      },
    );
  }
  return ormError(
    'ORM.ARGUMENT_INVALID',
    `Cannot filter ${model} on ${path}: its value is undefined`,
    {
      why: 'Leaving the field out would match documents the filter does not name.',
      nextActions: [
        {
          kind: 'user-choice',
          label: `If ${path} is required, check it before the query. If the filter is optional, write .with((q) => ${path} !== undefined && q.where({ ${path} })), which matches more documents when there is no value. To match documents that have no value, pass null.`,
        },
      ],
      meta,
    },
  );
}

/** Refuses an `undefined` found in the value of a filter expression, at `at`, which is inside the operand of `operator` on `field`. */
export function undefinedComparisonValue(
  place: { readonly model: string; readonly field?: string; readonly operator: string },
  at: UndefinedAt,
): Error {
  const { model, field, operator } = place;
  const { path, item } = at;
  const subject =
    field === undefined
      ? `Cannot filter ${model} with ${operator}`
      : `Cannot compare ${model}.${field} with ${operator}`;
  const inner = field === undefined ? path : path.slice(field.length + 1);
  const what =
    item !== undefined
      ? `item ${item} of the list${inner === '' ? '' : ` at ${inner}`} is undefined`
      : inner === ''
        ? 'the value is undefined'
        : `the value at ${inner} is undefined`;
  const example =
    field === undefined
      ? 'q.where(MongoExprFilter.of(…value…))'
      : `q.where(MongoFieldFilter.of('${field}', '${operator}', value))`;
  return ormError('ORM.ARGUMENT_INVALID', `${subject}: ${what}`, {
    why:
      item !== undefined
        ? 'An undefined item has no value to compare with, so the list would not say which documents were meant.'
        : 'The driver would send undefined as null, and a comparison with null also matches documents that do not have the field.',
    nextActions: [
      {
        kind: 'user-choice',
        label:
          item !== undefined
            ? removeUndefinedItems
            : `If the value is required, check it before the query. If the filter is optional, write .with((q) => value !== undefined && ${example}), which matches more documents when there is no value. To compare with no value, pass null.`,
      },
    ],
    meta: {
      model,
      method: 'where',
      ...ifDefined('field', field),
      operator,
      ...ifDefined('item', item),
      problem: 'undefined-comparison-value',
    },
  });
}

/** Refuses what the function given to `with` returned when it is neither a collection nor a value that skips it. */
export function assertWithResult(result: unknown, model: string): void {
  if (typeof result === 'object' || typeof result === 'function') return;
  throw ormError(
    'ORM.ARGUMENT_INVALID',
    `Cannot apply with to ${model}: its function returned ${describeGiven(result)}`,
    {
      why:
        typeof result === 'number' || typeof result === 'bigint'
          ? 'with leaves the collection unchanged for undefined, null, false and an empty string only. A number that is 0 would drop a filter that was meant.'
          : 'with leaves the collection unchanged for undefined, null, false and an empty string only. Any other value that is not a collection is a mistake in the function.',
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Return the collection, or the result of a call that reads or writes. For a filter on a number, write .with((q) => value !== undefined && q.where({ field: value })).',
        },
      ],
      meta: { method: 'with', model, problem: 'with-result-invalid' },
    },
  );
}
