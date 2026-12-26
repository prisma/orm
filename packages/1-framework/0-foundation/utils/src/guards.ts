import { types } from 'node:util';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Whether the value is a `Date`. The check reads the internal slot of the
 * value, so it also recognizes a `Date` created in another realm, such as a
 * `node:vm` context or another JavaScript heap, where `instanceof` is false. A
 * `Symbol.toStringTag` or a changed prototype does not affect it.
 */
export function isDateValue(value: unknown): value is Date {
  return types.isDate(value);
}

/**
 * Whether the value is a `Map`, including one created in another realm.
 */
export function isMapValue(value: unknown): value is Map<unknown, unknown> {
  return types.isMap(value);
}

/**
 * Whether the value is a `Set`, including one created in another realm.
 */
export function isSetValue(value: unknown): value is Set<unknown> {
  return types.isSet(value);
}
