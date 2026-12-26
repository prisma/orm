export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const mapSize = Object.getOwnPropertyDescriptor(Map.prototype, 'size')?.get;
const setSize = Object.getOwnPropertyDescriptor(Set.prototype, 'size')?.get;

/**
 * Whether the value is a `Date`. A brand check on the internal date slot also
 * recognizes a `Date` created in another realm, such as a `node:vm` context or
 * another JavaScript heap, where `instanceof` is false. Unlike a tag check it
 * ignores a `Symbol.toStringTag` that a value carries.
 */
export function isDateValue(value: unknown): value is Date {
  if (value instanceof Date) return true;
  try {
    Date.prototype.getTime.call(value as Date);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether the value is a `Map`, including one created in another realm.
 */
export function isMapValue(value: unknown): value is Map<unknown, unknown> {
  if (value instanceof Map) return true;
  if (!mapSize) return false;
  try {
    mapSize.call(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether the value is a `Set`, including one created in another realm.
 */
export function isSetValue(value: unknown): value is Set<unknown> {
  if (value instanceof Set) return true;
  if (!setSize) return false;
  try {
    setSize.call(value);
    return true;
  } catch {
    return false;
  }
}
