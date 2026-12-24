import { bsonScalarKey, documentEntries } from '@internal/mongo-value';

/** Text that two values share when they are equal whatever the order of their keys: for plain JSON, the JSON with its keys sorted. BSON scalars are compared by value, and numbers by their numeric value; `scalarKey` gives the text of a scalar. */
export function canonicalize(
  obj: unknown,
  scalarKey: (value: unknown) => string | undefined = bsonScalarKey,
): string {
  if (obj === undefined) return 'undefined';
  const scalar = scalarKey(obj);
  if (scalar !== undefined) return scalar;
  if (typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj))
    return `[${obj.map((entry) => canonicalize(entry, scalarKey)).join(',')}]`;
  const entries = documentEntries(Object(obj)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, value]) => `${JSON.stringify(key)}:${canonicalize(value, scalarKey)}`).join(',')}}`;
}
