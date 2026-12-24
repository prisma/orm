import { numericKey } from './bson-numeric';
import { bsonClassTag } from './bson-walk';

function hexOf(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function regularExpressionKey(pattern: unknown, options: string): string {
  return `RegExp(${JSON.stringify(pattern)},${[...new Set(options)].sort().join('')})`;
}

function bytesOfBinary(value: object): Uint8Array {
  const bytes: unknown = Reflect.get(value, 'buffer');
  const length: unknown = Reflect.get(value, 'position');
  if (!(bytes instanceof Uint8Array)) return new Uint8Array();
  return typeof length === 'number' ? bytes.subarray(0, length) : bytes;
}

/**
 * Text that two BSON scalars share exactly when they are the same value: numbers by their numeric value, since the driver reads a `long` as a JavaScript number, and a symbol as its string, which the driver reads it as. A document, an array, `undefined` and a `Code` with a scope have none.
 *
 * It recognises the classes of `bson` by their tag and loads no BSON library, so a client can use it at runtime.
 */
export function bsonScalarKey(value: unknown): string | undefined {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return JSON.stringify(value);
  }
  const numeric = numericKey(value);
  if (numeric !== undefined) return numeric;
  if (typeof value !== 'object') return undefined;
  if (value instanceof Date) return `Date(${value.getTime()})`;
  if (value instanceof RegExp) {
    // The driver reads the BSON option `s` as JavaScript's `g`, and writes `g` as `s`.
    return regularExpressionKey(value.source, value.flags.replace('g', 's'));
  }
  if (value instanceof Uint8Array) return `Binary(0,${hexOf(value)})`;
  switch (bsonClassTag(value)) {
    case 'ObjectId':
      return `ObjectId(${String(value)})`;
    case 'Binary':
      return `Binary(${String(Reflect.get(value, 'sub_type'))},${hexOf(bytesOfBinary(value))})`;
    case 'BSONRegExp':
      return regularExpressionKey(
        Reflect.get(value, 'pattern'),
        String(Reflect.get(value, 'options')),
      );
    case 'Timestamp':
      return `Timestamp(${String(value)})`;
    case 'BSONSymbol':
      return JSON.stringify(String(value));
    case 'Code':
      return Reflect.get(value, 'scope') == null
        ? `Code(${JSON.stringify(Reflect.get(value, 'code'))})`
        : undefined;
    case 'MinKey':
      return 'MinKey()';
    case 'MaxKey':
      return 'MaxKey()';
    default:
      return undefined;
  }
}
