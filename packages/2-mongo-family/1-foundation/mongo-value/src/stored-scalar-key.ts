import { numericKeyOfText } from './bson-numeric';
import { bsonScalarKey } from './bson-scalar-key';
import { extendedJsonKeyOf, isLeafForm } from './extended-json-form';

/**
 * `bsonScalarKey` for a value in the form `toExtendedJson` writes: `5`, `{ "$numberLong": "5" }` and `{ "$numberDecimal": "5.0" }` share one text, as MongoDB takes them for equal, and so do a symbol and its string. It gives `undefined` for every other document, which a caller compares by its members.
 */
export function storedScalarKey(json: unknown): string | undefined {
  const scalar = bsonScalarKey(json);
  if (scalar !== undefined || typeof json !== 'object' || json === null) return scalar;
  const key = extendedJsonKeyOf(json);
  if (key === undefined || !isLeafForm(json, key)) return undefined;
  const value: unknown = Reflect.get(json, key);
  switch (key) {
    case '$numberLong':
    case '$numberDouble':
    case '$numberDecimal':
      return key === '$numberDouble'
        ? bsonScalarKey(Number(value))
        : numericKeyOfText(String(value));
    case '$symbol':
      return bsonScalarKey(value);
    default:
      return undefined;
  }
}
