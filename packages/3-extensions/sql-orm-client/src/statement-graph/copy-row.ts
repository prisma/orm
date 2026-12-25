import type { StorageRow } from './edge';

/** A copy of a decoded row that shares no list, plain object, date or bytes with it. A value of another class is shared, since how to copy it is not known. */
export function copyRow(row: StorageRow): StorageRow {
  return Object.fromEntries(Object.entries(row).map(([name, value]) => [name, copyValue(value)]));
}

function copyValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(copyValue);
  if (value instanceof Date) return new Date(value);
  if (value instanceof Uint8Array) return new Uint8Array(value);
  return isPlainObject(value)
    ? Object.fromEntries(Object.entries(value).map(([name, part]) => [name, copyValue(part)]))
    : value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
