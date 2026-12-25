import { bsonClassTag, documentEntries } from './bson-walk';
import { base64Of, bytesOfBase64, bytesOfBinary } from './bytes';
import { extendedJsonKeyOf } from './extended-json-form';

const SUBTYPE_UUID = 4;

/** `mongosh` takes these two characters for the end of a line, also in a string, and `JSON.stringify` leaves them as they are. */
const LINE_END_ESCAPES: Readonly<Record<string, string>> = {
  '\u2028': '\\u2028',
  '\u2029': '\\u2029',
};

type Language = 'mongosh' | 'typescript';

/** How a printer prints: the language, and whether documents are in the form `toExtendedJson` writes. */
interface Printing {
  readonly language: Language;
  readonly stored: boolean;
}

function call(language: Language, name: string, ...args: readonly string[]): string {
  return `${language === 'typescript' ? 'new ' : ''}${name}(${args.join(', ')})`;
}

function dateText(language: Language, date: Date): string {
  const year = date.getUTCFullYear();
  if (Number.isNaN(year) || year < 0 || year > 9999) return `new Date(${date.getTime()})`;
  const text = JSON.stringify(date.toISOString());
  return language === 'mongosh' ? `ISODate(${text})` : `new Date(${text})`;
}

function binaryText(language: Language, bytes: Uint8Array, subType: number): string {
  if (subType === SUBTYPE_UUID && bytes.length === 16) {
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    const uuid = hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
    return call(language, 'UUID', JSON.stringify(uuid));
  }
  const base64 = JSON.stringify(base64Of(bytes));
  return language === 'mongosh'
    ? `BinData(${subType}, ${base64})`
    : `Binary.createFromBase64(${base64}, ${subType})`;
}

/** A value JSON cannot hold, as code that builds it, or `undefined` for a value JSON holds and for a document or an array. */
function scalarText(value: unknown, language: Language): string | undefined {
  if (typeof value === 'number') {
    if (Object.is(value, -0)) return '-0';
    return Number.isFinite(value) ? undefined : String(value);
  }
  if (typeof value === 'bigint') {
    return language === 'mongosh' ? `Long("${value}")` : `Long.fromString("${value}")`;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  if (value instanceof Date) return dateText(language, value);
  if (value instanceof RegExp) {
    return call(
      language,
      'BSONRegExp',
      JSON.stringify(value.source),
      JSON.stringify(value.flags.replace('g', 's')),
    );
  }
  if (value instanceof Uint8Array) return binaryText(language, value, 0);
  const tag = bsonClassTag(value);
  switch (tag) {
    case 'ObjectId':
    case 'Decimal128':
    case 'BSONSymbol':
      return call(language, tag, JSON.stringify(String(value)));
    case 'Int32':
    case 'Double':
      return call(language, tag, scalarText(Number(value), language) ?? String(Number(value)));
    case 'Long':
      return language === 'mongosh'
        ? `Long(${JSON.stringify(String(value))})`
        : `Long.fromString(${JSON.stringify(String(value))})`;
    case 'MinKey':
    case 'MaxKey':
      return call(language, tag);
    case 'Timestamp':
      return call(
        language,
        tag,
        `{ t: ${String(Reflect.get(value, 't'))}, i: ${String(Reflect.get(value, 'i'))} }`,
      );
    case 'BSONRegExp':
      return call(
        language,
        tag,
        JSON.stringify(Reflect.get(value, 'pattern')),
        JSON.stringify(Reflect.get(value, 'options')),
      );
    case 'Binary': {
      const bytes = bytesOfBinary(value) ?? new Uint8Array();
      return binaryText(language, bytes, Number(Reflect.get(value, 'sub_type')));
    }
    case 'Code': {
      const scope: unknown = Reflect.get(value, 'scope');
      return call(
        language,
        tag,
        JSON.stringify(Reflect.get(value, 'code')),
        ...(scope === undefined || scope === null
          ? []
          : [bsonText(scope, { language, stored: false })]),
      );
    }
    default:
      return undefined;
  }
}

/** What the document `json`, which `toExtendedJson` wrote for one value under `key`, prints as. */
function storedScalarText(json: object, key: string, printing: Printing): string | undefined {
  const { language } = printing;
  const value: unknown = Reflect.get(json, key);
  const member = (name: string): unknown => Reflect.get(Object(value), name);
  switch (key) {
    case '$oid':
      return call(language, 'ObjectId', JSON.stringify(value));
    case '$date':
      return dateText(
        language,
        new Date(typeof value === 'string' ? value : Number(member('$numberLong'))),
      );
    case '$numberLong':
      return language === 'mongosh'
        ? `Long(${JSON.stringify(value)})`
        : `Long.fromString(${JSON.stringify(value)})`;
    case '$numberDouble': {
      const number = Number(value);
      return scalarText(number, language) ?? call(language, 'Double', String(number));
    }
    case '$numberDecimal':
      return call(language, 'Decimal128', JSON.stringify(value));
    case '$binary':
      return binaryText(
        language,
        bytesOfBase64(String(member('base64'))) ?? new Uint8Array(),
        Number.parseInt(String(member('subType')), 16),
      );
    case '$timestamp':
      return call(
        language,
        'Timestamp',
        `{ t: ${String(member('t'))}, i: ${String(member('i'))} }`,
      );
    case '$regularExpression':
      return call(
        language,
        'BSONRegExp',
        JSON.stringify(member('pattern')),
        JSON.stringify(member('options')),
      );
    case '$code': {
      const scope: unknown = Reflect.get(json, '$scope');
      return call(
        language,
        'Code',
        JSON.stringify(value),
        ...(scope === undefined ? [] : [bsonText(scope, printing)]),
      );
    }
    case '$symbol':
      return call(language, 'BSONSymbol', JSON.stringify(value));
    case '$minKey':
      return call(language, 'MinKey');
    case '$maxKey':
      return call(language, 'MaxKey');
    default:
      return undefined;
  }
}

/** `"__proto__": …` in an object literal sets the prototype and no field, unless the name is computed. */
function memberName(name: string): string {
  return name === '__proto__' ? '["__proto__"]' : JSON.stringify(name);
}

function bsonText(value: unknown, printing: Printing): string {
  const scalar = scalarText(value, printing.language);
  if (scalar !== undefined) return scalar;
  if (Array.isArray(value)) return `[${value.map((entry) => bsonText(entry, printing)).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const key = printing.stored ? extendedJsonKeyOf(value) : undefined;
    const stored = key === undefined ? undefined : storedScalarText(value, key, printing);
    if (stored !== undefined) return stored;
    const entries = documentEntries(value).filter(([, entry]) => entry !== undefined);
    return `{${entries.map(([name, entry]) => `${memberName(name)}:${bsonText(entry, printing)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? String(value);
}

/**
 * A value as `mongosh` takes it: `ObjectId("…")`, `ISODate("…")`, `UUID("…")`, and what JSON holds as `JSON.stringify` writes it. With `stored`, the documents in it are in the form `toExtendedJson` writes, so `{ $oid: "…" }` is printed as `ObjectId("…")`.
 */
export function mongoshText(value: unknown, options?: { readonly stored?: boolean }): string {
  const text = bsonText(value, { language: 'mongosh', stored: options?.stored === true });
  return text.replace(/[\u2028\u2029]/g, (end) => LINE_END_ESCAPES[end] ?? end);
}

/** A value JSON cannot hold, as the TypeScript that builds it, such as `new ObjectId("…")`, or `undefined` for a value JSON holds and for a document or an array. */
export function typescriptScalarText(value: unknown): string | undefined {
  return scalarText(value, 'typescript');
}
