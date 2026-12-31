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
import { bsonClassTag } from '@internal/mongo-value';
import { dateOfThisRealm, isDate, isValidDate } from '@internal/type-implementations/date';
import {
  decimalTextWithoutExponent,
  decimalTextWithoutLeadingZeros,
  isDecimalText,
  printedDecimalText,
} from '@internal/type-implementations/decimal';
import { ifDefined } from '@internal/utils/defined';
import type { NextAction } from '@internal/utils/structured-error';
import { counted } from '@internal/utils/text';
import { Binary, Decimal128, Double, Long, ObjectId, UUID } from 'bson';
import { BSON_TYPE_BY_TAG } from './bson-types';
import { mongoTargetError } from './mongo-target-errors';

const BASE64_TEXT = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/**
 * Checks the BSON type tag rather than `instanceof`: the driver deserialises with its own load of `bson` (CommonJS, where this module may be loaded as ESM), so a value read from the database need not be an instance of the class imported here.
 */
function hasBsonTypeTag(value: unknown, tag: 'Long' | 'Binary' | 'ObjectId'): boolean {
  return (
    typeof value === 'object' && value !== null && '_bsontype' in value && value._bsontype === tag
  );
}

function isLong(value: unknown): value is Long {
  return hasBsonTypeTag(value, 'Long');
}

function isDecimal128(value: unknown): value is Decimal128 {
  return typeof value === 'object' && value !== null && bsonClassTag(value) === 'Decimal128';
}

function isBinary(value: unknown): value is Binary {
  return hasBsonTypeTag(value, 'Binary');
}

/**
 * Turns a stored `int`, `long` or `double` into a `number` or `bigint`. The driver returns one of these already, or an `Int32`, `Double` or `Long`, as `promoteValues`, `promoteLongs` and `useBigInt64` decide. Any other value is returned as it is.
 */
function unwrapNumber(wire: unknown): unknown {
  if (typeof wire !== 'object' || wire === null) return wire;
  switch (bsonClassTag(wire)) {
    case 'Int32':
    case 'Double':
      return Number(wire);
    case 'Long':
      return isLong(wire) ? wire.toBigInt() : wire;
    default:
      return wire;
  }
}

/** Whether the driver read `wire` as binary data. A stored document with a `_bsontype` key is not that. */
function isStoredBinary(wire: unknown): wire is Binary {
  return typeof wire === 'object' && wire !== null && bsonClassTag(wire) === 'Binary';
}

/** `RUNTIME.DECODE_FAILED` for binary data of a subtype the codec does not read. */
function binaryDecodeFailed(
  codecId: string,
  message: string,
  subtype: number,
  nextActions?: readonly NextAction[],
): never {
  throw mongoTargetError('RUNTIME.DECODE_FAILED', `${codecId} ${message}`, {
    ...ifDefined('nextActions', nextActions),
    meta: { codecId, received: 'binData', subtype },
  });
}

function decodeFailed(
  codecId: string,
  message: string,
  received: unknown,
  nextActions?: readonly NextAction[],
): never {
  throw mongoTargetError('RUNTIME.DECODE_FAILED', `${codecId} ${message}`, {
    ...ifDefined('nextActions', nextActions),
    meta: { codecId, received: typeof received },
  });
}

const RECEIVED_PREVIEW_LIMIT = 100;

function encodeFailed(
  codecId: string,
  message: string,
  received: unknown,
  nextActions?: readonly NextAction[],
): never {
  throw mongoTargetError('RUNTIME.ENCODE_FAILED', `${codecId} ${message}`, {
    ...ifDefined('nextActions', nextActions),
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
  if (value instanceof Uint8Array) return 'a Uint8Array';
  if (isBinary(value)) return `binary data of subtype ${value.sub_type}`;
  return typeof value;
}

function refuseType(
  codecId: string,
  expected: string,
  value: unknown,
  received = describeReceived(value),
  nextActions?: readonly NextAction[],
): never {
  return encodeFailed(
    codecId,
    `value must be ${expected}; received ${received}`,
    value,
    nextActions,
  );
}

/** What the driver handed over, by its BSON type as far as that is known, and never by its value. */
function describeWire(wire: unknown): string {
  if (typeof wire === 'bigint') return 'a BSON long';
  if (typeof wire !== 'object') return `a ${typeof wire}`;
  if (wire === null) return 'null';
  if (Array.isArray(wire)) return 'an array';
  if (isDate(wire)) {
    return isValidDate(wire) ? 'a BSON date' : 'a BSON date outside the range of a JavaScript Date';
  }
  if (wire instanceof RegExp) return 'a BSON regex';
  if (wire instanceof Uint8Array) return 'BSON binData';
  const tag = bsonClassTag(wire);
  return tag === undefined || tag === 'DBRef'
    ? 'a document'
    : `a BSON ${BSON_TYPE_BY_TAG[tag] ?? tag}`;
}

function refuseWire(
  codecId: string,
  expected: string,
  wire: unknown,
  received = describeWire(wire),
): never {
  return decodeFailed(codecId, `wire value must be ${expected}; received ${received}`, wire);
}

export function stringDecode(codecId: string, wire: unknown): string {
  return typeof wire === 'string' ? wire : refuseWire(codecId, 'a string', wire);
}

export function booleanDecode(codecId: string, wire: unknown): boolean {
  return typeof wire === 'boolean' ? wire : refuseWire(codecId, 'a boolean', wire);
}

export function dateDecode(codecId: string, wire: unknown): Date {
  return isValidDate(wire) ? wire : refuseWire(codecId, 'a BSON date', wire);
}

export function objectIdDecode(codecId: string, wire: unknown): string {
  const hex =
    typeof wire === 'object' && wire !== null && bsonClassTag(wire) === 'ObjectId'
      ? hexStringOf(wire)
      : undefined;
  return hex ?? refuseWire(codecId, 'an ObjectId', wire);
}

/** The `number` equal to a stored `int`, `long` or `double`; `undefined` for a `long` that no `number` equals and for any other value. */
function exactNumberOf(wire: unknown): number | undefined {
  const stored = unwrapNumber(wire);
  if (typeof stored === 'number') return stored;
  if (typeof stored !== 'bigint') return undefined;
  const number = Number(stored);
  return BigInt(number) === stored ? number : undefined;
}

/** Describes a stored value that `exactNumberOf` refused. A `long` gets a text of its own, because it is refused only when a `double` can't hold it exactly. */
function describeRefusedAsDouble(wire: unknown): string {
  return typeof unwrapNumber(wire) === 'bigint'
    ? 'a BSON long that a double would round'
    : describeWire(wire);
}

export function doubleDecode(codecId: string, wire: unknown): number {
  return (
    exactNumberOf(wire) ?? refuseWire(codecId, 'a number', wire, describeRefusedAsDouble(wire))
  );
}

export function vectorDecode(codecId: string, wire: unknown): readonly number[] {
  if (!Array.isArray(wire)) return refuseWire(codecId, 'an array of numbers', wire);
  if (wire.every((element) => typeof element === 'number')) return wire;
  return wire.map(
    (element, index) =>
      exactNumberOf(element) ??
      refuseWire(
        codecId,
        'an array of numbers',
        wire,
        `an array whose element ${index} is ${describeRefusedAsDouble(element)}`,
      ),
  );
}

export function int32Decode(codecId: string, wire: unknown): number {
  const stored = unwrapNumber(wire);
  const number = typeof stored === 'bigint' ? Number(stored) : stored;
  if (typeof number === 'number' && isIntegerIn(number, INT32_RANGE)) return number;
  const fault =
    Number.isFinite(number) && !Number.isInteger(number)
      ? 'a number with a fraction'
      : 'a number outside the range';
  return refuseWire(
    codecId,
    `a whole number from ${INT32_RANGE.min} to ${INT32_RANGE.max}`,
    wire,
    typeof number === 'number' ? fault : describeWire(wire),
  );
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
  if (typeof value !== 'object' || value === null || !hasBsonTypeTag(value, 'ObjectId')) {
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

/**
 * A stored double with a fraction, which a 64-bit integer codec cannot read. Such values were written through a Prisma 6 `Int` while its contract used the 32-bit codec, which took any number.
 */
function refuseFractionalDouble(codecId: string, wire: number): never {
  return decodeFailed(
    codecId,
    `wire value is the fractional double ${wire}, and a 64-bit integer holds whole numbers only. Rewrite each such stored value as a long, rounded or cut off ({ $toLong: { $round: [<value>, 0] } }, or $trunc in place of $round), mapping over the list when the value sits in one. The upgrade guide step prisma6-int-written-as-long has the queries for a plain field, a list and a list of composite values.`,
    wire,
  );
}

export function int64Decode(codecId: string, stored: unknown): bigint {
  const wire = unwrapNumber(stored);
  if (typeof wire === 'bigint') return wire;
  if (typeof wire === 'number' && Number.isSafeInteger(wire)) return BigInt(wire);
  if (typeof wire === 'number' && Number.isFinite(wire) && !Number.isInteger(wire)) {
    return refuseFractionalDouble(codecId, wire);
  }
  return decodeFailed(codecId, 'wire value must be a Long or a safe integer', wire);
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

function safeIntegerOf(codecId: string, value: bigint): number {
  if (value < SAFE_INTEGER_BIGINT_RANGE.min || value > SAFE_INTEGER_BIGINT_RANGE.max) {
    decodeFailed(
      codecId,
      `wire value must be a whole number ${SAFE_INTEGERS}; received ${value}`,
      value,
    );
  }
  return Number(value);
}

export function int64NumberDecode(codecId: string, stored: unknown): number {
  const wire = unwrapNumber(stored);
  if (typeof wire === 'bigint') return safeIntegerOf(codecId, wire);
  if (typeof wire === 'number' && isIntegerIn(wire, SAFE_INTEGER_RANGE)) return wire;
  if (typeof wire === 'number' && Number.isFinite(wire) && !Number.isInteger(wire)) {
    return refuseFractionalDouble(codecId, wire);
  }
  return decodeFailed(
    codecId,
    `wire value must be a whole number ${SAFE_INTEGERS}; received ${describeReceived(wire)}`,
    wire,
  );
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

const LEAVE_OUT_ON_PRISMA_6 =
  'In a Prisma 6 schema, leave the field out with select instead, and load related documents with a query of their own, until the project moves to a Prisma 8 schema; Unsupported("...") is read as Bson there, but hides the field from the Prisma 6 client.';

const UUID_GUIDE_URL =
  'https://github.com/prisma/orm/blob/main/docs/reference/scalar-types.md#uuids-and-binary-subtypes';
const UUID_GUIDE = `How to: ${UUID_GUIDE_URL}`;

const OPEN_UUID_GUIDE: NextAction = {
  kind: 'open-url',
  label: 'Read how UUIDs and binary subtypes are stored and rewritten',
  url: UUID_GUIDE_URL,
};
const DECLARE_BSON: NextAction = {
  kind: 'edit-file',
  label: 'Declare the field Bson, which keeps the subtype',
  reason: 'An _id cannot be Bson: read such an _id with db.raw.',
};
const LEAVE_OUT_WITH_SELECT: NextAction = {
  kind: 'edit-file',
  label: 'In a Prisma 6 schema, leave the field out with select instead',
  reason:
    'Load related documents with a query of their own. Unsupported("...") would hide the field from the Prisma 6 client.',
};
const BSON_READS_BOTH = 'Bson reads both, but an _id cannot be Bson.';

function refuseBinarySubtype(codecId: string, wire: Binary): never {
  const subtype = wire.sub_type;
  if (isUuidBinary(wire)) {
    return binaryDecodeFailed(
      codecId,
      `wire value is a UUID, binary data of subtype 4, and a Uint8Array would lose the subtype. Declare the field Uuid, after rewriting any plain bytes the field also holds. If you cannot rewrite those, declare it Bson, which reads both; an _id cannot be Bson. ${LEAVE_OUT_ON_PRISMA_6} ${UUID_GUIDE}`,
      subtype,
      [
        {
          kind: 'user-choice',
          label:
            'In a Prisma 8 schema, declare the field Uuid after rewriting any plain bytes it also holds, or Bson if you cannot rewrite them',
          reason: BSON_READS_BOTH,
        },
        LEAVE_OUT_WITH_SELECT,
        OPEN_UUID_GUIDE,
      ],
    );
  }
  return binaryDecodeFailed(
    codecId,
    `wire value is binary data of subtype ${subtype}, and a Uint8Array would lose the subtype. Declare the field Bson, which keeps it. An _id cannot be Bson: read such an _id with db.raw. ${LEAVE_OUT_ON_PRISMA_6}`,
    subtype,
    [
      {
        ...DECLARE_BSON,
        label: 'In a Prisma 8 schema, declare the field Bson, which keeps the subtype',
      },
      LEAVE_OUT_WITH_SELECT,
    ],
  );
}

/**
 * Copies the bytes of a `Binary` of subtype 0 into a plain `Uint8Array`, which cannot hold a subtype, so any other subtype is refused, and so is a bare `Uint8Array`, whose subtype is unknown.
 */
export function binaryDecode(codecId: string, wire: Binary): Uint8Array {
  if (!isStoredBinary(wire)) {
    return decodeFailed(
      codecId,
      `wire value must be a Binary; received ${describeReceived(wire)}`,
      wire,
    );
  }
  if (wire.sub_type !== Binary.SUBTYPE_DEFAULT) return refuseBinarySubtype(codecId, wire);
  return new Uint8Array(wire.value());
}

const UUID_BYTES = 16;
const UUID_TEXT = /^(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;
const UUID_FORMS = 'a UUID as 32 hexadecimal digits, with or without hyphens as 8-4-4-4-12';

function isUuidBinary(value: Binary): boolean {
  return value.sub_type === Binary.SUBTYPE_UUID && value.length() === UUID_BYTES;
}

/** Whether `text` is a UUID with or without its hyphens, in either case: the texts the driver's `UUID` accepts. */
export function isUuidText(text: string): boolean {
  return UUID_TEXT.test(text);
}

function canonicalUuidText(text: string): string {
  return new UUID(text).toString();
}

/**
 * A `UUID` is rebuilt from its bytes, so one from any major version of `bson` works.
 */
export function uuidEncode(codecId: string, value: string): UUID {
  if (typeof value === 'string' && isUuidText(value)) return new UUID(value);
  const wire: unknown = value;
  if (isBinary(wire) && isUuidBinary(wire)) {
    return new UUID(new Uint8Array(wire.buffer.subarray(0, UUID_BYTES)));
  }
  const isBytes = wire instanceof Uint8Array;
  const received = isBytes
    ? 'a Uint8Array. Pass its text: new UUID(bytes).toString(), with UUID from @prisma/orm-mongo/bson'
    : describeReceived(value);
  const label = isBytes
    ? 'Pass the text of the bytes: new UUID(bytes).toString(), with UUID from @prisma/orm-mongo/bson'
    : 'Pass the UUID as text of 32 hexadecimal digits, as in "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11"';
  return refuseType(codecId, `${UUID_FORMS}, or a UUID from the driver`, value, received, [
    { kind: 'edit-file', label },
  ]);
}

export function uuidDecode(codecId: string, wire: Binary): string {
  if (!isStoredBinary(wire)) {
    return decodeFailed(
      codecId,
      `wire value must be a UUID, binary data of subtype 4; received ${describeReceived(wire)}`,
      wire,
      typeof wire === 'string'
        ? [
            {
              kind: 'user-choice',
              label: 'Rewrite the stored text as a UUID of subtype 4, or declare the field String',
            },
            OPEN_UUID_GUIDE,
          ]
        : undefined,
    );
  }
  if (isUuidBinary(wire)) return new UUID(new Uint8Array(wire.value())).toString();
  return binaryDecodeFailed(
    codecId,
    `wire value ${notAUuid(wire)}`,
    wire.sub_type,
    notAUuidActions(wire),
  );
}

function notAUuidActions(wire: Binary): readonly NextAction[] | undefined {
  switch (wire.sub_type) {
    case Binary.SUBTYPE_DEFAULT:
      return [
        {
          kind: 'user-choice',
          label:
            'Rewrite the stored value as a UUID of subtype 4, or declare the field Bson, or Bytes if the bytes are not a UUID',
          reason: BSON_READS_BOTH,
        },
        OPEN_UUID_GUIDE,
      ];
    case Binary.SUBTYPE_UUID_OLD:
      return [
        {
          kind: 'user-choice',
          label:
            'Rewrite the stored value as subtype 4, reading the bytes in the order of the driver that wrote them',
          reason: 'Which driver wrote the value cannot be read from it.',
        },
        OPEN_UUID_GUIDE,
      ];
    case Binary.SUBTYPE_UUID:
      return undefined;
    default:
      return [DECLARE_BSON];
  }
}

function notAUuid(wire: Binary): string {
  switch (wire.sub_type) {
    case Binary.SUBTYPE_DEFAULT:
      return `was written as plain binary data, subtype 0, and a UUID is subtype 4. If the bytes are a UUID, rewrite the stored value as one, or declare the field Bson, which reads both; an _id cannot be Bson. If they are not, declare the field Bytes. ${UUID_GUIDE}`;
    case Binary.SUBTYPE_UUID_OLD:
      return `is a UUID in the old form, subtype 3. Drivers wrote its bytes in different orders, so which UUID it is cannot be known. Rewrite the stored value as subtype 4, reading the bytes in the order of the driver that wrote them. ${UUID_GUIDE}`;
    case Binary.SUBTYPE_UUID:
      return `is binary data of subtype 4 with ${counted(wire.length(), 'byte')}, and a UUID has 16.`;
    default:
      return `is binary data of subtype ${wire.sub_type}, and a UUID is subtype 4. Declare the field Bson, which keeps the subtype. An _id cannot be Bson: read such an _id with db.raw.`;
  }
}

/** Reads a UUID in any form {@link isUuidText} takes; {@link spellUuidJson} writes the one the type stores. */
export function readUuidJson(owner: string, json: JsonValue): string {
  return readJsonMatching(owner, json, UUID_TEXT, UUID_FORMS);
}

/** The UUID in lower case with hyphens, as the driver's `UUID` writes it. */
export function spellUuidJson(json: JsonValue): JsonValue {
  return typeof json === 'string' ? canonicalUuidText(json) : json;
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
