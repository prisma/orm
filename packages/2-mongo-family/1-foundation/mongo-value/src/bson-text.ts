import { blindCast } from '@internal/utils/casts';
import type { Binary, Code } from 'bson';
import { bsonTypeTag } from './bson-walk';

const SUBTYPE_UUID = 4;

export type Dialect = 'mongosh' | 'typescript';

function call(dialect: Dialect, name: string, ...args: readonly string[]): string {
  return `${dialect === 'typescript' ? 'new ' : ''}${name}(${args.join(', ')})`;
}

function dateText(dialect: Dialect, date: Date): string {
  const year = date.getUTCFullYear();
  if (Number.isNaN(year) || year < 0 || year > 9999) return `new Date(${date.getTime()})`;
  const text = JSON.stringify(date.toISOString());
  return dialect === 'mongosh' ? `ISODate(${text})` : `new Date(${text})`;
}

function binaryText(dialect: Dialect, bytes: Uint8Array, subType: number): string {
  if (subType === SUBTYPE_UUID && bytes.length === 16) {
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    const uuid = hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
    return call(dialect, 'UUID', JSON.stringify(uuid));
  }
  const base64 = JSON.stringify(
    btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join('')),
  );
  return dialect === 'mongosh'
    ? `BinData(${subType}, ${base64})`
    : `Binary.createFromBase64(${base64}, ${subType})`;
}

/** A value JSON cannot hold, as code that builds it, or `undefined` for a value JSON holds and for a document or an array. */
export function bsonScalarText(value: unknown, dialect: Dialect): string | undefined {
  if (typeof value === 'number') {
    if (Object.is(value, -0)) return '-0';
    return Number.isFinite(value) ? undefined : String(value);
  }
  if (typeof value === 'bigint') {
    return dialect === 'mongosh' ? `Long("${value}")` : `Long.fromString("${value}")`;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  if (value instanceof Date) return dateText(dialect, value);
  if (value instanceof RegExp) {
    return call(
      dialect,
      'BSONRegExp',
      JSON.stringify(value.source),
      JSON.stringify(value.flags.replace('g', 's')),
    );
  }
  if (value instanceof Uint8Array) return binaryText(dialect, value, 0);
  const tag = bsonTypeTag(value);
  switch (tag) {
    case 'ObjectId':
    case 'Decimal128':
    case 'BSONSymbol':
      return call(dialect, tag, JSON.stringify(String(value)));
    case 'Int32':
    case 'Double':
      return call(dialect, tag, bsonScalarText(Number(value), dialect) ?? String(Number(value)));
    case 'Long':
      return dialect === 'mongosh'
        ? `Long(${JSON.stringify(String(value))})`
        : `Long.fromString(${JSON.stringify(String(value))})`;
    case 'MinKey':
    case 'MaxKey':
      return call(dialect, tag);
    case 'Timestamp':
      return call(
        dialect,
        tag,
        `{ t: ${String(Reflect.get(value, 't'))}, i: ${String(Reflect.get(value, 'i'))} }`,
      );
    case 'BSONRegExp':
      return call(
        dialect,
        tag,
        JSON.stringify(Reflect.get(value, 'pattern')),
        JSON.stringify(Reflect.get(value, 'options')),
      );
    case 'Binary': {
      const binary = blindCast<Binary, 'the tag says which bson class it is'>(value);
      return binaryText(dialect, binary.value(), binary.sub_type);
    }
    case 'Code': {
      const { code, scope } = blindCast<Code, 'the tag says which bson class it is'>(value);
      return call(
        dialect,
        tag,
        JSON.stringify(code),
        ...(scope == null ? [] : [bsonText(scope, dialect)]),
      );
    }
    default:
      return undefined;
  }
}

/** A value as code of `dialect`: `ObjectId("…")` for `mongosh`, `new ObjectId("…")` for TypeScript, and what JSON holds as `JSON.stringify` writes it. */
function bsonText(value: unknown, dialect: Dialect): string {
  const scalar = bsonScalarText(value, dialect);
  if (scalar !== undefined) return scalar;
  if (Array.isArray(value)) return `[${value.map((entry) => bsonText(entry, dialect)).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value).filter(([, entry]) => entry !== undefined);
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${bsonText(entry, dialect)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? String(value);
}

/** A value as `mongosh` takes it: `ObjectId("…")`, `ISODate("…")`, `UUID("…")`, and what JSON holds as `JSON.stringify` writes it. */
export function mongoshText(value: unknown): string {
  return bsonText(value, 'mongosh');
}
