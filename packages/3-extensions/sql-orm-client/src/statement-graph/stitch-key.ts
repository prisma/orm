import { ormError } from '../orm-errors';

/** The string a `Map` keys a decoded row identity by: equal decoded keys give equal strings. */
export function stitchKey(parts: readonly unknown[]): string {
  const stitched = stitchedKey(parts);
  if (stitched !== undefined) {
    return stitched;
  }
  const kind = kindOf(parts.find((part) => partText(part) === undefined));
  throw ormError(
    'ORM.ROW_IDENTITY_MISSING',
    `An include matches child rows to their parents by key, and a key value of kind "${kind}" cannot be matched. Key a relation by columns that decode to a number, string, bigint, boolean, byte array, date or Temporal value.`,
    { meta: { kind } },
  );
}

function stitchedKey(parts: readonly unknown[]): string | undefined {
  const texts = parts.map(partText);
  if (texts.includes(undefined)) {
    return undefined;
  }
  return texts.length === 1 ? texts[0] : JSON.stringify(texts);
}

/** Like {@link stitchKey}, but values of different types, such as `1` and `'1'` in a JSON column, give different strings, and a value that has no text equal values share gives `undefined`. */
export function typedKey(parts: readonly unknown[]): string | undefined {
  const texts = parts.map(partText);
  return texts.includes(undefined)
    ? undefined
    : JSON.stringify(parts.map((part, index) => [typeOf(part), texts[index]]));
}

function typeOf(value: unknown): string {
  return typeof value === 'object' ? Object.prototype.toString.call(value) : typeof value;
}

function partText(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean') {
    return String(value);
  }
  if (value instanceof Uint8Array) {
    return Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  if (value instanceof Date) return value.toISOString();
  return isTemporal(value) ? String(value) : undefined;
}

function isTemporal(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    String(Reflect.get(value, Symbol.toStringTag)).startsWith('Temporal.')
  );
}

function kindOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}
