import * as bson from 'bson';
import {
  Binary,
  BSON,
  BSONRegExp,
  BSONSymbol,
  Code,
  Decimal128,
  Double,
  Int32,
  Long,
  MaxKey,
  MinKey,
  ObjectId,
  Timestamp,
  UUID,
} from 'bson';
import { describe, expect, it } from 'vitest';
import { toExtendedJson } from '../src/extended-json';
import { fromExtendedJson as readWith } from '../src/read-extended-json';

const fromExtendedJson = (json: unknown) => readWith(json, bson);

const id = '64b000000000000000000001';
const uuid = '00112233-4455-6677-8899-aabbccddeeff';
const INT32_MAX = 2 ** 31 - 1;
const INT32_MIN = -(2 ** 31);

const numbers = [
  ...[0, -0, 1, 1.5, -1, INT32_MAX, INT32_MAX + 1, INT32_MIN, INT32_MIN - 1, 2 ** 53, 1e300],
  ...[5e-324, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY],
];

const values: readonly unknown[] = [
  ...[null, true, false, '', '1', 'a', 'é😀\ufffd'],
  ...numbers,
  ...numbers.map((number) => new Double(number)),
  ...[0, 1, -1, INT32_MAX, INT32_MIN].map((number) => new Int32(number)),
  ...[0n, 1n, -1n, 2n ** 31n, 2n ** 63n - 1n, -(2n ** 63n)],
  ...['0', '1', '2147483648', '9223372036854775807'].map((text) => Long.fromString(text)),
  Long.MAX_UNSIGNED_VALUE,
  ...['0', '-0', '1', '1.0', '1.5', '1E+3', '1000', 'NaN', 'Infinity', '-Infinity'].map(
    (text) => new Decimal128(text),
  ),
  new ObjectId(id),
  ObjectId.createFromHexString(id),
  ...[0, -1, 1, 1_577_836_800_000, Date.UTC(10_000, 0, 1) - 1, Date.UTC(10_000, 0, 1)].map(
    (time) => new Date(time),
  ),
  new Uint8Array(),
  new Uint8Array([1, 2]),
  Buffer.from([1, 2]),
  new Binary(new Uint8Array([1, 2])),
  new Binary(new Uint8Array([1, 2]), 2),
  new Binary(new Uint8Array([1, 2]), 5),
  new UUID(uuid),
  new Binary(new UUID(uuid).buffer, 4),
  new Binary(new Uint8Array([1, 2]), 4),
  Binary.fromInt8Array(new Int8Array([1, -2])),
  Binary.fromFloat32Array(new Float32Array([1.5])),
  Binary.fromPackedBits(new Uint8Array([1]), 3),
  ...[/a/, /a/i, /a/im],
  ...['', 'i', 'mi', 's', 'x'].map((options) => new BSONRegExp('a', options)),
  new Code('a'),
  new Code('a', null),
  new Code('a', {}),
  ...[1, new Int32(1), new Double(1)].map((b) => new Code('a', { b })),
  new BSONSymbol('a'),
  new Timestamp({ t: 1, i: 2 }),
  new Timestamp({ t: 2, i: 1 }),
  new Timestamp({ t: 4_294_967_295, i: 4_294_967_295 }),
  new MinKey(),
  new MaxKey(),
  ...[[], {}, [1, new Int32(1)], { a: 1, b: 2 }, { b: 2, a: 1 }],
  { $regex: 'a', $options: 'i' },
  { $ref: 'users', $id: new ObjectId(id) },
];

const bytesOf = (value: unknown) => Buffer.from(BSON.serialize({ value })).toString('hex');
const textOf = (value: unknown) => JSON.stringify(toExtendedJson(value).assertOk().json);

const rows = values.map((value, index) => ({
  name: `${index}: ${textOf(value)}`,
  bytes: bytesOf(value),
  text: textOf(value),
}));

describe('one BSON value has one written form', () => {
  it.each(rows)('$name is read as the BSON value it was written from', ({ bytes, text }) => {
    const read = fromExtendedJson(JSON.parse(text)).assertOk();
    expect(bytesOf(read)).toBe(bytes);
    expect(textOf(read)).toBe(text);
  });

  it.each(rows)(
    '$name shares its text with the values that have its bytes, and no other',
    (row) => {
      const names = (same: (other: (typeof rows)[number]) => boolean) =>
        rows.filter(same).map(({ name }) => name);
      expect(names(({ text }) => text === row.text)).toEqual(
        names(({ bytes }) => bytes === row.bytes),
      );
    },
  );

  it('stores the flag s of a JavaScript regular expression, which the driver drops', () => {
    expect(textOf(/a/s)).toBe(textOf(new BSONRegExp('a', 's')));
    expect(bytesOf(/a/s)).toBe(bytesOf(/a/));
  });
});
