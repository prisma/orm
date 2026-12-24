import type { JsonValue } from '@internal/contract/types';
import {
  INT32_RANGE,
  INT64_RANGE,
  isIntegerIn,
  isNonFiniteText,
  readJsonInteger,
  readJsonIntegerText,
  readJsonMatching,
  refuseJsonValue,
  SAFE_INTEGER_BIGINT_RANGE,
  SAFE_INTEGER_RANGE,
} from '@internal/framework-components/codec';
import { dateOfThisRealm, isDate, isValidDate } from '@internal/type-implementations/date';
import {
  decimalTextWithoutExponent,
  decimalTextWithoutLeadingZeros,
  isDecimalText,
  printedDecimalText,
} from '@internal/type-implementations/decimal';
import { counted } from '@internal/utils/text';
import { Binary, Decimal128, Double, Long, ObjectId } from 'bson';
import { BSON_TYPE_BY_TAG, bsonClassTag, bsonTypeTag } from './bson-walk';
import { mongoTargetError } from './mongo-target-errors';

const BASE64_TEXT = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/**
 * Whether the driver read `wire` as an instance of the `bson` class `tag`. Checks the BSON type tag rather than `instanceof`: the driver deserialises with its own load of `bson` (CommonJS, where this module may be loaded as ESM), so a value read from the database need not be an instance of the class imported here. A stored document with a `_bsontype` key is not one.
 */
function hasBsonTypeTag(
  wire: unknown,
  tag: 'Long' | 'Decimal128' | 'Binary' | 'ObjectId' | 'Int32' | 'Double' | 'BSONSymbol',
): boolean {
  return typeof wire === 'object' && wire !== null && bsonClassTag(wire) === tag;
}

function isLong(value: unknown): value is Long {
  return hasBsonTypeTag(value, 'Long');
}

function isDecimal128(value: unknown): value is Decimal128 {
  return hasBsonTypeTag(value, 'Decimal128');
}

function isBinary(value: unknown): value is Binary {
  return hasBsonTypeTag(value, 'Binary');
}

function decodeFailed(codecId: string, message: string, received: unknown): never {
  throw mongoTargetError('RUNTIME.DECODE_FAILED', `${codecId} ${message}`, {
    meta: { codecId, received: typeof received },
  });
}

const RECEIVED_PREVIEW_LIMIT = 100;

function encodeFailed(codecId: string, message: string, received: unknown): never {
  throw mongoTargetError('RUNTIME.ENCODE_FAILED', `${codecId} ${message}`, {
    meta: { codecId, received: String(received).slice(0, RECEIVED_PREVIEW_LIMIT) },
  });
}

function describeReceived(value: unknown): string {
  if (typeof value === 'number') return String(value);
  if (typeof value === 'bigint') return `${value}n`;
  if (typeof value === 'string') {
    return `string ${JSON.stringify(value.slice(0, RECEIVED_PREVIEW_LIMIT))}`;
  }
  if (value === null) return 'null';
  if (isDate(value)) return isValidDate(value) ? 'a Date' : 'an invalid Date';
  if (Array.isArray(value)) return 'an array';
  return typeof value;
}

/** What the driver handed over, as a decode error names it: a number or text by its value, any other value by its BSON type. */
function describeWire(wire: unknown): string {
  const number = wireNumber(wire);
  if (number !== undefined) return String(number);
  if (typeof wire !== 'object' || wire === null || isDate(wire) || Array.isArray(wire)) {
    return describeReceived(wire);
  }
  if (wire instanceof RegExp) return 'a regex';
  if (wire instanceof Uint8Array) return 'binData';
  const tag = bsonClassTag(wire);
  if (tag === undefined || tag === 'DBRef') return 'a document';
  const type = BSON_TYPE_BY_TAG[tag] ?? tag;
  return `${/^[aeiou]/.test(type) ? 'an' : 'a'} ${type}`;
}

function refuseWire(codecId: string, expected: string, wire: unknown): never {
  return decodeFailed(
    codecId,
    `wire value must be ${expected}; received ${describeWire(wire)}`,
    wire,
  );
}

/**
 * A stored `int`, `long` or `double` in any form the driver hands over: a `number` by default, an `Int32`, `Double` or `Long` with `promoteValues: false` or `promoteLongs: false`, a `Long` past 53 bits, and a `bigint` with `useBigInt64`. `undefined` for a value of another type.
 */
function wireNumber(wire: unknown): number | bigint | undefined {
  if (typeof wire === 'number' || typeof wire === 'bigint') return wire;
  if (isLong(wire)) return wire.toBigInt();
  if (hasBsonTypeTag(wire, 'Int32') || hasBsonTypeTag(wire, 'Double')) return Number(wire);
  return undefined;
}

/** A stored `string` or `symbol`, which the driver hands over as a string, or as a `BSONSymbol` with `promoteValues: false`. */
export function wireText(wire: unknown): string | undefined {
  if (typeof wire === 'string') return wire;
  return hasBsonTypeTag(wire, 'BSONSymbol') ? String(wire) : undefined;
}

export function stringDecode(codecId: string, wire: unknown): string {
  return wireText(wire) ?? refuseWire(codecId, 'a string', wire);
}

export function booleanDecode(codecId: string, wire: unknown): boolean {
  return typeof wire === 'boolean' ? wire : refuseWire(codecId, 'a boolean', wire);
}

export function objectIdDecode(codecId: string, wire: unknown): string {
  const hex =
    typeof wire === 'object' && wire !== null && hasBsonTypeTag(wire, 'ObjectId')
      ? hexStringOf(wire)
      : undefined;
  return hex ?? refuseWire(codecId, 'an ObjectId', wire);
}

function refuseType(
  codecId: string,
  expected: string,
  value: unknown,
  received = describeReceived(value),
): never {
  return encodeFailed(codecId, `value must be ${expected}; received ${received}`, value);
}

export function stringEncode(codecId: string, value: string): string {
  if (typeof value !== 'string') refuseType(codecId, 'a string', value);
  return value;
}

export function booleanEncode(codecId: string, value: boolean): boolean {
  if (typeof value !== 'boolean') refuseType(codecId, 'a boolean', value);
  return value;
}

/**
 * The driver writes an invalid `Date` as the epoch, so one is refused with any other non-`Date` value.
 */
export function dateEncode(codecId: string, value: Date): Date {
  if (!isValidDate(value)) {
    refuseType(codecId, 'a valid Date', value);
  }
  return dateOfThisRealm(value);
}

const OBJECT_ID_TEXT = /^[0-9a-fA-F]{24}$/;

function hexStringOf(value: object): string | undefined {
  const toHexString: unknown = Reflect.get(value, 'toHexString');
  if (typeof toHexString !== 'function') return undefined;
  const hex: unknown = Reflect.apply(toHexString, value, []);
  return typeof hex === 'string' && OBJECT_ID_TEXT.test(hex) ? hex : undefined;
}

/**
 * `new ObjectId(...)` makes a fresh id from `null` or `undefined` and reads a number as a timestamp, so only a string, which the constructor accepts only as 24 hex digits, or an `ObjectId` is passed to it. An `ObjectId` is rebuilt from its hex string, so one from any major version of `bson` works.
 */
export function objectIdEncode(codecId: string, value: string): ObjectId {
  const expected = 'a 24-digit hex string or an ObjectId';
  if (typeof value === 'string') {
    try {
      return new ObjectId(value);
    } catch {
      return refuseType(codecId, expected, value);
    }
  }
  if (typeof value !== 'object' || value === null || bsonTypeTag(value) !== 'ObjectId') {
    return refuseType(codecId, expected, value);
  }
  const hex = hexStringOf(value);
  if (hex === undefined) {
    return refuseType(
      codecId,
      expected,
      value,
      'an object tagged ObjectId whose toHexString() does not return 24 hex digits',
    );
  }
  return new ObjectId(hex);
}

export function vectorEncode(codecId: string, value: readonly number[]): readonly number[] {
  if (!Array.isArray(value) || !value.every((element) => typeof element === 'number')) {
    refuseType(codecId, 'an array of numbers', value);
  }
  return value;
}

/**
 * Wraps the number in the driver's `Double`, because the driver writes a whole JavaScript number in the int32 range as a BSON `int`, which a `double` validator refuses.
 */
export function doubleEncode(codecId: string, value: number): Double {
  if (typeof value !== 'number') {
    encodeFailed(codecId, `value must be a number; received ${describeReceived(value)}`, value);
  }
  return new Double(value);
}

/** A `long` is read when a `number` holds it exactly: MongoDB compares numbers by value, so a filter finds it by the number read. */
export function doubleDecode(codecId: string, wire: unknown): number {
  const number = wireNumber(wire);
  if (typeof number === 'number') return number;
  if (number !== undefined && isSafeIntegerBigint(number)) return Number(number);
  return refuseWire(codecId, `a double, an int, or a long ${SAFE_INTEGERS}`, wire);
}

export function int32Decode(codecId: string, wire: unknown): number {
  const stored = wireNumber(wire);
  const number =
    typeof stored === 'bigint' && isSafeIntegerBigint(stored) ? Number(stored) : stored;
  if (typeof number === 'number' && isIntegerIn(number, INT32_RANGE)) return number;
  if (typeof number === 'number' && isFraction(number)) {
    return refuseFractionalDouble(codecId, number, INT32_REPAIR);
  }
  const range = `a whole number from ${INT32_RANGE.min} to ${INT32_RANGE.max}`;
  return number === undefined
    ? refuseWire(codecId, range, wire)
    : decodeFailed(
        codecId,
        `wire value must be ${range}; received ${describeWire(wire)}${
          Number.isSafeInteger(number)
            ? `. A field of type BigInt(as: number) reads whole numbers up to ${SAFE_INTEGER_RANGE.max}`
            : ''
        }`,
        wire,
      );
}

/** The list the driver returned, or one with each `Int32`, `Double`, `Long` and `bigint` in it as the number it holds. */
export function vectorDecode(codecId: string, wire: unknown): readonly number[] {
  if (!Array.isArray(wire)) return refuseWire(codecId, 'an array of numbers', wire);
  const elements: readonly unknown[] = wire;
  if (elements.every((element) => typeof element === 'number')) return elements;
  return elements.map((element, index) => {
    const number = wireNumber(element);
    if (typeof number === 'number') return number;
    if (number !== undefined && isSafeIntegerBigint(number)) return Number(number);
    return decodeFailed(
      codecId,
      `wire value must be an array of numbers; received one whose element ${index} is ${describeWire(element)}`,
      wire,
    );
  });
}

export function int32Encode(codecId: string, value: number): number {
  if (!isIntegerIn(value, INT32_RANGE)) {
    encodeFailed(
      codecId,
      `value must be an integer from ${INT32_RANGE.min} to ${INT32_RANGE.max}; received ${describeReceived(value)}`,
      value,
    );
  }
  return value;
}

export function objectIdToJson(codecId: string, value: string): string {
  if (typeof value !== 'string' || !OBJECT_ID_TEXT.test(value)) {
    encodeFailed(codecId, 'value must be 24 hexadecimal digits', value);
  }
  return value;
}

/** Whether `text` is an ObjectId's 24 hexadecimal digits, in either case. */
export function isObjectIdText(text: string): boolean {
  return OBJECT_ID_TEXT.test(text);
}

/** Reads ObjectId hex in either case; {@link spellObjectIdJson} writes the lower case the type stores. */
export function readObjectIdJson(owner: string, json: JsonValue): string {
  return readJsonMatching(owner, json, OBJECT_ID_TEXT, '24 hexadecimal digits');
}

/** The ObjectId hex in lower case, as the driver's `toHexString` writes it. */
export function spellObjectIdJson(json: JsonValue): JsonValue {
  return typeof json === 'string' ? json.toLowerCase() : json;
}

export function int32ToJson(codecId: string, value: number): number {
  if (!isIntegerIn(value, INT32_RANGE)) {
    encodeFailed(
      codecId,
      `value must be an integer from ${INT32_RANGE.min} to ${INT32_RANGE.max}`,
      value,
    );
  }
  return value;
}

export function readInt32Json(owner: string, json: JsonValue): number {
  return readJsonInteger(owner, json, INT32_RANGE);
}

export function dateToJson(codecId: string, value: Date): string {
  if (!isValidDate(value)) {
    encodeFailed(codecId, 'value must be a valid Date', value);
  }
  return value.toISOString();
}

/**
 * The JSON form is the text `Date.toISOString()` writes, so a string that does not read back to that same text is refused.
 */
export function readDateJson(owner: string, json: JsonValue): JsonValue {
  const date = typeof json === 'string' ? new Date(json) : undefined;
  if (date === undefined || Number.isNaN(date.getTime()) || date.toISOString() !== json) {
    return refuseJsonValue(owner, 'a date and time in UTC as Date.toISOString writes it', json);
  }
  return json;
}

/** Reads an array of numbers, of exactly `length` numbers when the column sets one. */
export function readVectorJson(owner: string, json: JsonValue, length?: number): number[] {
  const expected =
    length === undefined ? 'an array of numbers' : `an array of ${counted(length, 'number')}`;
  if (!Array.isArray(json) || (length !== undefined && json.length !== length)) {
    return refuseJsonValue(owner, expected, json);
  }
  const numbers: number[] = [];
  for (const element of json) {
    if (typeof element !== 'number') return refuseJsonValue(owner, expected, element);
    if (!Number.isFinite(element)) {
      return refuseJsonValue(owner, 'an array of finite numbers', json);
    }
    numbers.push(element);
  }
  return numbers;
}

/**
 * `Long.fromBigInt` keeps the low 64 bits of any bigint, so an out-of-range value would be stored as a different number without error.
 */
function isInt64(value: bigint): boolean {
  return value >= INT64_RANGE.min && value <= INT64_RANGE.max;
}

function requireInt64(codecId: string, value: bigint): bigint {
  if (!isInt64(value)) encodeFailed(codecId, 'value is outside the signed 64-bit range', value);
  return value;
}

export function int64Encode(codecId: string, value: bigint): Long {
  if (typeof value !== 'bigint') encodeFailed(codecId, 'value must be a bigint', value);
  return Long.fromBigInt(requireInt64(codecId, value));
}

interface FractionRepair {
  readonly integer: string;
  readonly bsonType: string;
  readonly conversion: string;
  readonly guide: string;
}

const INT32_REPAIR: FractionRepair = {
  integer: '32-bit',
  bsonType: 'an int',
  conversion: '$toInt',
  guide: '',
};

/** Such values were written through a Prisma 6 `Int` while its contract used the 32-bit codec, which took any number. */
const INT64_REPAIR: FractionRepair = {
  integer: '64-bit',
  bsonType: 'a long',
  conversion: '$toLong',
  guide:
    ' The upgrade guide step prisma6-int-written-as-long has the queries for a plain field, a list and a list of composite values.',
};

function isFraction(value: number): boolean {
  return Number.isFinite(value) && !Number.isInteger(value);
}

/** Refuses a stored double with a fraction, which an integer codec cannot read, saying how to repair it. */
function refuseFractionalDouble(codecId: string, wire: number, repair: FractionRepair): never {
  const { integer, bsonType, conversion, guide } = repair;
  return decodeFailed(
    codecId,
    `wire value is the fractional double ${wire}, and a ${integer} integer holds whole numbers only. Rewrite each such stored value as ${bsonType}, rounded or cut off ({ ${conversion}: { $round: [<value>, 0] } }, or $trunc in place of $round), mapping over the list when the value sits in one.${guide}`,
    wire,
  );
}

export function int64Decode(codecId: string, wire: unknown): bigint {
  const number = wireNumber(wire);
  if (typeof number === 'bigint') return number;
  if (number !== undefined && Number.isSafeInteger(number)) return BigInt(number);
  if (number !== undefined && isFraction(number)) {
    return refuseFractionalDouble(codecId, number, INT64_REPAIR);
  }
  return refuseWire(codecId, 'a Long or a safe integer', wire);
}

/**
 * A schema-written default arrives as a `number`; one that is a safe integer names its value exactly, so it is accepted like `pg/int8@1` accepts it.
 */
export function int64ToJson(codecId: string, value: bigint | number): string {
  if (typeof value === 'bigint') return requireInt64(codecId, value).toString();
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value).toString();
  return encodeFailed(codecId, 'value must be a bigint or a safe integer', value);
}

export function readInt64Json(owner: string, json: JsonValue): JsonValue {
  readJsonIntegerText(owner, json, INT64_RANGE);
  return json;
}

const SAFE_INTEGERS = `from ${SAFE_INTEGER_RANGE.min} to ${SAFE_INTEGER_RANGE.max}`;

export function int64NumberEncode(codecId: string, value: number): Long {
  if (!isIntegerIn(value, SAFE_INTEGER_RANGE)) {
    encodeFailed(
      codecId,
      `value must be an integer ${SAFE_INTEGERS}; received ${describeReceived(value)}`,
      value,
    );
  }
  return Long.fromNumber(value);
}

function isSafeIntegerBigint(value: bigint): boolean {
  return value >= SAFE_INTEGER_BIGINT_RANGE.min && value <= SAFE_INTEGER_BIGINT_RANGE.max;
}

export function int64NumberDecode(codecId: string, wire: unknown): number {
  const number = wireNumber(wire);
  if (typeof number === 'bigint' && isSafeIntegerBigint(number)) return Number(number);
  if (typeof number === 'number' && isIntegerIn(number, SAFE_INTEGER_RANGE)) return number;
  if (typeof number === 'number' && isFraction(number)) {
    return refuseFractionalDouble(codecId, number, INT64_REPAIR);
  }
  return refuseWire(codecId, `a whole number ${SAFE_INTEGERS}`, wire);
}

export function int64NumberToJson(codecId: string, value: number): string {
  return int64NumberEncode(codecId, value).toString();
}

/** A `number` holds an integer exactly only within the safe integer range, so digit text past it is refused. */
export function int64NumberFromDigits(codecId: string, digits: JsonValue): number {
  return Number(readJsonIntegerText(codecId, digits, SAFE_INTEGER_BIGINT_RANGE));
}

/** Decimal text without an exponent, or `NaN`, `Infinity` or `-Infinity`, which a Decimal128 also holds. */
function isStoredDecimalText(value: unknown): value is string {
  return typeof value === 'string' && (isDecimalText(value) || isNonFiniteText(value));
}

function requireStoredDecimalText(codecId: string, value: string): string {
  if (!isStoredDecimalText(value)) {
    encodeFailed(
      codecId,
      'value must be decimal text without an exponent, or NaN, Infinity or -Infinity',
      value,
    );
  }
  return value;
}

export function decimal128Encode(codecId: string, value: string): Decimal128 {
  requireStoredDecimalText(codecId, value);
  try {
    return Decimal128.fromString(value);
  } catch (error) {
    return encodeFailed(
      codecId,
      `value cannot be stored as a Decimal128 exactly: ${error instanceof Error ? error.message : String(error)}`,
      value,
    );
  }
}

export function decimal128Wire(codecId: string, wire: unknown): Decimal128 {
  if (!isDecimal128(wire)) {
    return decodeFailed(codecId, 'wire value must be a Decimal128', wire);
  }
  return wire;
}

export function decimal128Decode(codecId: string, wire: Decimal128): string {
  if (!isDecimal128(wire)) {
    return decodeFailed(codecId, 'wire value must be a Decimal128', wire);
  }
  const text = decimalTextWithoutExponent(wire.toString());
  if (text === undefined) return decodeFailed(codecId, 'wire value is not decimal text', wire);
  return text;
}

export function decimal128ToJson(codecId: string, value: string): string {
  return requireStoredDecimalText(codecId, value);
}

/** Whether a Decimal128 holds the decimal text exactly: the text it writes back is the same number, digit for digit. */
export function decimal128HoldsExactly(text: string): boolean {
  let written: string;
  try {
    written = Decimal128.fromString(text).toString();
  } catch {
    return false;
  }
  return decimalTextWithoutExponent(written) === printedDecimalText(text);
}

/**
 * The stored form is what the codec writes, so it follows the encode rule: decimal text without an exponent, or `NaN`, `Infinity` or `-Infinity`, that a Decimal128 holds exactly. A value a Decimal128 would round is refused.
 */
export function readDecimal128Json(owner: string, json: JsonValue): string {
  const expected =
    'decimal text without an exponent that a Decimal128 holds exactly, or NaN, Infinity or -Infinity';
  return isStoredDecimalText(json) && decimal128HoldsExactly(json)
    ? json
    : refuseJsonValue(owner, expected, json);
}

/** The decimal text without leading zeros, as MongoDB writes it, keeping negative zero. */
export function spellDecimal128Json(json: JsonValue): JsonValue {
  return typeof json === 'string' ? decimalTextWithoutLeadingZeros(json) : json;
}

export function binaryEncode(codecId: string, value: Uint8Array): Binary {
  if (!(value instanceof Uint8Array)) encodeFailed(codecId, 'value must be a Uint8Array', value);
  return new Binary(value);
}

/**
 * The driver reads binData as a `Binary`, or as a `Buffer` with `promoteBuffers: true`; either becomes a plain `Uint8Array` copy of the bytes.
 */
export function binaryDecode(codecId: string, wire: Binary | Uint8Array): Uint8Array {
  if (wire instanceof Uint8Array) return new Uint8Array(wire);
  if (!isBinary(wire)) {
    return decodeFailed(codecId, 'wire value must be a Binary or a Uint8Array', wire);
  }
  return new Uint8Array(wire.value());
}

export function binaryToBase64(value: Uint8Array): string {
  return Buffer.from(value).toString('base64');
}

/** Whether `text` is base64, with or without padding bits set. */
export function isBase64Text(text: string): boolean {
  return BASE64_TEXT.test(text);
}

/** Reads base64 with or without padding bits set; {@link spellBase64Json} writes the base64 the type stores. */
export function readBinaryJson(owner: string, json: JsonValue): string {
  return readJsonMatching(owner, json, BASE64_TEXT, 'base64 text');
}

/** The base64 of the same bytes with padding bits zero, as `Buffer` writes it. */
export function spellBase64Json(json: JsonValue): JsonValue {
  return typeof json === 'string' ? Buffer.from(json, 'base64').toString('base64') : json;
}

export function binaryFromBase64(base64: string): Uint8Array {
  return new Uint8Array(Buffer.from(base64, 'base64'));
}
