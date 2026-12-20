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
    ? `${given} If the filter is optional, write .with((q) => filter !== undefined && q.where(filter)), which matches more rows when there is no filter.`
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
