import { bsonScalarKey, documentEntries } from '@internal/mongo-value';

/** Text that two values share when they are equal whatever the order of their keys: for plain JSON, the JSON with its keys sorted. BSON scalars are compared by value, and numbers by their numeric value. */
export function canonicalize(obj: unknown): string {
  return canonicalizeWith(bsonScalarKey, obj);
}

/** `canonicalize` with another text for scalars: `scalarKey` gives it, or `undefined` for a value to compare by its members. */
export function canonicalizeWith(
  scalarKey: (value: unknown) => string | undefined,
  obj: unknown,
): string {
  if (obj === undefined) return 'undefined';
  const scalar = scalarKey(obj);
  if (scalar !== undefined) return scalar;
  if (typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) {
    return `[${obj.map((entry) => canonicalizeWith(scalarKey, entry)).join(',')}]`;
  }
  const entries = documentEntries(Object(obj)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, value]) => `${JSON.stringify(key)}:${canonicalizeWith(scalarKey, value)}`).join(',')}}`;
}
