import { literalObjectIn } from '@internal/mongo-schema-ir';
import { extendedJsonKeyOf } from '@internal/mongo-value/extended-json';
import { fromExtendedJson } from '@internal/mongo-value/extended-json-reader';
import { isPlainObject } from '../value-walk';

function filterValue(stored: unknown): unknown {
  if (Array.isArray(stored)) return stored.map(filterValue);
  if (typeof stored !== 'object' || stored === null || !isPlainObject(stored)) return stored;
  const literal = literalObjectIn(stored);
  if (literal === undefined && extendedJsonKeyOf(stored) !== undefined) {
    const read = fromExtendedJson(stored);
    return read.ok ? read.value : stored;
  }
  return indexFilterValues(literal ?? stored);
}

/** An index's filter with its BSON values, from the form the schema IR holds. An ordinary object that looks like Extended JSON becomes that object again. */
export function indexFilterValues(filter: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(filter).map(([key, value]) => [key, filterValue(value)]),
  );
}
