import type { Result } from '@internal/utils/result';
import { child, isPlainObject } from './bson-walk';
import { bytesOfBase64 } from './bytes';
import { isDecimal128Text } from './decimal128-form';
import { type ExtendedJsonRefusal, refuse, resultOf } from './extended-json-refusal';

interface KeyMeaning {
  readonly value: string;
  /** The code that builds the value. */
  readonly code: string;
}

/** Each key Extended JSON gives a meaning, with the value it stands for. */
export const KEY_MEANINGS: ReadonlyMap<string, KeyMeaning> = new Map([
  ['$oid', { value: 'an ObjectId', code: 'new ObjectId("…")' }],
  ['$date', { value: 'a date', code: 'new Date("…")' }],
  ['$numberInt', { value: 'an Int32', code: 'new Int32(…)' }],
  ['$numberLong', { value: 'a Long', code: 'Long.fromString("…")' }],
  ['$numberDouble', { value: 'a Double', code: 'new Double(…)' }],
  ['$numberDecimal', { value: 'a Decimal128', code: 'new Decimal128("…")' }],
  ['$binary', { value: 'a Binary', code: 'new Binary(bytes, subType)' }],
  ['$timestamp', { value: 'a Timestamp', code: 'new Timestamp({ t: …, i: … })' }],
  [
    '$regularExpression',
    { value: 'a regular expression', code: 'new BSONRegExp("pattern", "options")' },
  ],
  ['$code', { value: 'a Code', code: 'new Code("…")' }],
  ['$symbol', { value: 'a BSONSymbol', code: 'new BSONSymbol("…")' }],
  ['$minKey', { value: 'a MinKey', code: 'new MinKey()' }],
  ['$maxKey', { value: 'a MaxKey', code: 'new MaxKey()' }],
  ['$uuid', { value: 'a UUID', code: 'new UUID("…")' }],
]);

/** The code to write in place of the Extended JSON `document` with the key `key`. */
export function codeInsteadOf(document: object, key: string): string | undefined {
  return key === '$date' && typeof Reflect.get(document, key) !== 'string'
    ? 'new Date(…), with the milliseconds since 1970 as a number,'
    : KEY_MEANINGS.get(key)?.code;
}

/** The first key of `document` that Extended JSON gives a meaning, if it has one. */
export function extendedJsonKeyOf(document: object): string | undefined {
  return Object.keys(document).find((key) => KEY_MEANINGS.has(key));
}

const INT32 = { min: -(2 ** 31), max: 2 ** 31 - 1 };
const INT64 = { min: -(2n ** 63n), max: 2n ** 63n - 1n };
const UINT32_MAX = 2 ** 32 - 1;

/** The first instant after the years ISO 8601 text holds without a sign, which end with 9999. */
const YEAR_10000 = Date.UTC(10_000, 0, 1);

export function isInt32(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isInteger(value) && value >= INT32.min && value <= INT32.max
  );
}

export function isInt64(value: bigint): boolean {
  return value >= INT64.min && value <= INT64.max;
}

export function longForm(value: bigint): { readonly $numberLong: string } {
  return { $numberLong: value.toString() };
}

/** A JavaScript number as JSON holds it, or the form of one that JSON loses. */
export function numberForm(value: number): number | { readonly $numberDouble: string } {
  if (Object.is(value, -0)) return { $numberDouble: '-0.0' };
  return Number.isFinite(value) ? value : { $numberDouble: String(value) };
}

/** A BSON `double`. The driver stores a whole number that fits in 32 bits as an `int`, so only the others can be plain numbers. */
export function doubleForm(value: number): number | { readonly $numberDouble: string } {
  const form = numberForm(value);
  return typeof form === 'number' && isInt32(form) ? { $numberDouble: `${form}.0` } : form;
}

export function dateForm(date: Date): { readonly $date: string | { $numberLong: string } } {
  const time = date.getTime();
  return {
    $date:
      time < 0 || time >= YEAR_10000
        ? longForm(BigInt(time))
        : date.toISOString().replace('.000Z', 'Z'),
  };
}

/** Refuses text that BSON does not hold as it is: the driver writes half of a surrogate pair as U+FFFD, so two texts would be one value. */
export function checkText(text: string, path: string): void {
  if (/\p{Surrogate}/u.test(text)) {
    refuse(
      path,
      `the text ${JSON.stringify(text)}, which has half of a surrogate pair`,
      'write text that is valid Unicode instead',
    );
  }
}

export function checkKey(key: string, path: string): void {
  checkText(key, path);
  if (key.includes('\0')) {
    refuse(
      path,
      'a key with a NUL character',
      'write a key without it, since BSON has no such key',
    );
  }
}

/** Refuses a document with a `_bsontype` key: the driver takes it for a value of its library, and refuses to store it. */
export function checkBsonTag(document: object, path: string): void {
  const tag: unknown = Reflect.get(document, '_bsontype');
  if (tag !== undefined && tag !== null) {
    refuse(
      path,
      `a document with the key "_bsontype", ${JSON.stringify(tag)}`,
      'write the document without that key, which the MongoDB driver keeps for its own classes',
    );
  }
}

function isDocument(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' && value !== null && !Array.isArray(value) && isPlainObject(value)
  );
}

function hasKeys(value: unknown, ...keys: readonly string[]): value is Record<string, unknown> {
  return isDocument(value) && Object.keys(value).join() === keys.join();
}

function isValidText(value: unknown): value is string {
  return typeof value === 'string' && !/\p{Surrogate}/u.test(value);
}

function isLongForm(value: unknown): value is { readonly $numberLong: string } {
  return (
    hasKeys(value, '$numberLong') &&
    typeof value['$numberLong'] === 'string' &&
    /^(?:0|-?[1-9]\d{0,18})$/.test(value['$numberLong']) &&
    isInt64(BigInt(value['$numberLong']))
  );
}

function isDateForm(value: unknown): boolean {
  const written: unknown = isLongForm(value) ? value.$numberLong : value;
  if (typeof written !== 'string') return false;
  const date = new Date(isLongForm(value) ? Number(written) : written);
  return (
    !Number.isNaN(date.getTime()) && JSON.stringify(dateForm(date).$date) === JSON.stringify(value)
  );
}

const VECTOR_SUBTYPE = '09';
const VECTOR = { int8: 0x03, float32: 0x27, packedBit: 0x10 };

/** Whether a vector's first two bytes, its type and its padding, fit its length, which the driver checks before it stores one. */
function isVector(bytes: Uint8Array): boolean {
  const [type, padding] = bytes;
  switch (type) {
    case VECTOR.int8:
      return padding === 0;
    case VECTOR.float32:
      return padding === 0 && (bytes.length - 2) % 4 === 0;
    case VECTOR.packedBit:
      return padding === undefined || (bytes.length === 2 ? padding === 0 : padding <= 7);
    default:
      return true;
  }
}

function isBinaryForm(value: unknown): boolean {
  if (!hasKeys(value, 'base64', 'subType')) return false;
  const { base64, subType } = value;
  if (typeof base64 !== 'string' || typeof subType !== 'string') return false;
  const bytes = bytesOfBase64(base64);
  return (
    bytes !== undefined &&
    /^[0-9a-f]{2}$/.test(subType) &&
    (subType !== VECTOR_SUBTYPE || isVector(bytes))
  );
}

function isUint32(value: unknown): boolean {
  return Number.isInteger(value) && Number(value) >= 0 && Number(value) <= UINT32_MAX;
}

function isRegularExpressionForm(value: unknown): boolean {
  if (!hasKeys(value, 'pattern', 'options')) return false;
  const { pattern, options } = value;
  return (
    isValidText(pattern) &&
    !pattern.includes('\0') &&
    typeof options === 'string' &&
    /^i*l*m*s*u*x*$/.test(options)
  );
}

/** Whether the value under a key of Extended JSON is what the writer puts there. `$numberInt` and `$uuid` are never written: an int32 is a plain number, and a UUID is a `$binary`. */
const FORMS: ReadonlyMap<string, (value: unknown) => boolean> = new Map([
  ['$oid', (value) => typeof value === 'string' && /^[0-9a-f]{24}$/.test(value)],
  ['$date', isDateForm],
  ['$numberLong', (value) => isLongForm({ $numberLong: value })],
  [
    '$numberDouble',
    (value) =>
      typeof value === 'string' &&
      JSON.stringify(doubleForm(Number(value))) === JSON.stringify({ $numberDouble: value }),
  ],
  ['$numberDecimal', (value) => typeof value === 'string' && isDecimal128Text(value)],
  ['$binary', isBinaryForm],
  [
    '$timestamp',
    (value) => hasKeys(value, 't', 'i') && isUint32(value['t']) && isUint32(value['i']),
  ],
  ['$regularExpression', isRegularExpressionForm],
  ['$code', isValidText],
  ['$symbol', isValidText],
  ['$minKey', (value) => value === 1],
  ['$maxKey', (value) => value === 1],
]);

/** Whether a document with the Extended JSON key `key` is one the writer writes, apart from the scope of a `$code`. */
export function isLeafForm(json: object, key: string): boolean {
  const hasScope = key === '$code' && Object.hasOwn(json, '$scope');
  return (
    (hasScope
      ? hasKeys(json, key, '$scope') &&
        isDocument(json['$scope']) &&
        extendedJsonKeyOf(json['$scope']) === undefined
      : hasKeys(json, key)) && FORMS.get(key)?.(Reflect.get(json, key)) === true
  );
}

/** Refuses a document with an Extended JSON key that the writer does not write in this form. */
export function checkLeaf(json: object, key: string, path: string): void {
  if (!isLeafForm(json, key)) {
    refuse(
      path,
      `${JSON.stringify(json)}, which is not Extended JSON in the form Prisma writes`,
      `write ${codeInsteadOf(json, key)} instead`,
      'extendedJsonKey',
      json,
    );
  }
  if (Object.hasOwn(json, '$scope')) check(Reflect.get(json, '$scope'), child(path, '$scope'));
}

function check(json: unknown, path: string): void {
  if (json === null || typeof json === 'boolean') return;
  if (typeof json === 'string') {
    checkText(json, path);
    return;
  }
  if (typeof json === 'number' && typeof numberForm(json) === 'number') return;
  if (Array.isArray(json)) {
    for (const [index, entry] of json.entries()) check(entry, child(path, index));
    return;
  }
  if (!isDocument(json)) {
    refuse(path, `${String(json)}, which is not a JSON value`, 'write a JSON value instead');
    return;
  }
  checkBsonTag(json, path);
  const key = extendedJsonKeyOf(json);
  if (key !== undefined) {
    checkLeaf(json, key, path);
    return;
  }
  for (const [name, entry] of Object.entries(json)) {
    checkKey(name, child(path, name));
    check(entry, child(path, name));
  }
}

/** Checks that a stored value has exactly the form `toExtendedJson` writes. It builds no value, and needs no BSON library. */
export function checkExtendedJson(json: unknown): Result<void, ExtendedJsonRefusal> {
  return resultOf(() => check(json, ''));
}
