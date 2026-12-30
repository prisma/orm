import { documentEntries } from '@internal/mongo-value';
import { bsonScalarKey } from '@internal/mongo-value/bson-scalar-key';

/**
 * Key-order-sensitive structural comparison, which compares BSON scalars by value and numbers by their numeric value. For key-order-independent
 * comparison, use `canonicalize` from `@internal/mongo-contract`.
 */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  if (a === undefined || b === undefined) return false;
  const aKey = bsonScalarKey(a);
  const bKey = bsonScalarKey(b);
  if (aKey !== undefined || bKey !== undefined) return aKey === bKey;
  if (typeof a !== typeof b) return false;

  if (Array.isArray(a)) {
    if (!Array.isArray(b)) return false;
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }

  if (typeof a === 'object' && typeof b === 'object') {
    const aEntries = documentEntries(a);
    const bEntries = documentEntries(b);
    return (
      aEntries.length === bEntries.length &&
      aEntries.every(([key, value], index) => {
        const other = bEntries[index];
        return other !== undefined && other[0] === key && deepEqual(value, other[1]);
      })
    );
  }

  return false;
}
