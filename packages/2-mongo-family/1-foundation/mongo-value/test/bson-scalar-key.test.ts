import {
  Binary,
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
} from 'bson';
import { describe, expect, it } from 'vitest';
import { compareNumeric } from '../src/bson-numeric';
import { bsonScalarKey } from '../src/bson-scalar-key';

const id = '64b000000000000000000001';

describe('bsonScalarKey', () => {
  it.each<readonly [left: unknown, right: unknown]>([
    [new Long(5), 5],
    [new Int32(5), new Double(5)],
    [5n, new Decimal128('5.00')],
    [new Decimal128('1E+2'), 100],
    [new Decimal128('0.5'), 0.5],
    [new Decimal128('-0'), 0],
    [new Decimal128('NaN'), Number.NaN],
    [new Decimal128('-Infinity'), Number.NEGATIVE_INFINITY],
    [Long.fromString('9007199254740993'), new Decimal128('9007199254740993')],
    [new Date(1), new Date(1)],
    [new ObjectId(id), new ObjectId(id)],
    [new Uint8Array([1]), new Binary(new Uint8Array([1]))],
    [/a/i, new BSONRegExp('a', 'i')],
    [new BSONSymbol('a'), 'a'],
    [new Code('a'), new Code('a')],
    [new MinKey(), new MinKey()],
  ])('is the same for %s and %s', (left, right) => {
    expect(bsonScalarKey(left)).toBeTypeOf('string');
    expect(bsonScalarKey(left)).toBe(bsonScalarKey(right));
  });

  it('is the same for the option s and the flag g the driver reads it as', () => {
    expect(bsonScalarKey(new BSONRegExp('a', 'is'))).toBe(bsonScalarKey(/a/gi));
  });

  it.each<readonly [left: unknown, right: unknown]>([
    [new Date(1), new Date(2)],
    [new ObjectId(id), new ObjectId('64b000000000000000000002')],
    [new ObjectId(id), id],
    [new Decimal128('0.1'), 0.1],
    [Long.fromString('9007199254740993'), 9007199254740992],
    [new Binary(new Uint8Array([1]), 0), new Binary(new Uint8Array([1]), 5)],
    [/a/, /b/],
    [/a/, /a/i],
    [new MinKey(), new MaxKey()],
    [new Timestamp({ t: 1, i: 2 }), new Timestamp({ t: 1, i: 3 })],
    [Number.NaN, null],
    [new Date(1), 1],
    [5, '5'],
  ])('differs for %s and %s', (left, right) => {
    expect(bsonScalarKey(left)).not.toBe(bsonScalarKey(right));
  });

  it('is the same for an unsigned Long and the signed number it is stored as', () => {
    expect(bsonScalarKey(Long.MAX_UNSIGNED_VALUE)).toBe(bsonScalarKey(-1));
  });

  it('is the JSON of a plain JSON scalar', () => {
    for (const value of [1, 1.5, -2, 1e21, 'a', true, null]) {
      expect(bsonScalarKey(value)).toBe(JSON.stringify(value));
    }
  });

  it.each([[{ a: 1 }], [[1]], [undefined], [{ _bsontype: 'ObjectId' }]])(
    'is none for %j',
    (value) => {
      expect(bsonScalarKey(value)).toBeUndefined();
    },
  );
});

describe('compareNumeric', () => {
  it.each<readonly [left: unknown, right: unknown, order: number | undefined]>([
    [new Long(5), 4, 1],
    [new Long(5), new Decimal128('5.0'), 0],
    [0.1, new Decimal128('0.1'), 1],
    [new Decimal128('1E+6000'), Number.POSITIVE_INFINITY, -1],
    [Number.NEGATIVE_INFINITY, new Int32(-1), -1],
    [Number.NaN, 1, undefined],
    ['5', 5, undefined],
  ])('compares %s and %s', (left, right, order) => {
    expect(compareNumeric(left, right)).toBe(order);
  });
});
