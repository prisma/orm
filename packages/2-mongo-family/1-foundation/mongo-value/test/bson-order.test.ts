import {
  Binary,
  BSONSymbol,
  Code,
  Decimal128,
  Double,
  Long,
  MaxKey,
  MinKey,
  ObjectId,
  Timestamp,
  UUID,
} from 'bson';
import { describe, expect, it } from 'vitest';
import { compareBsonScalars } from '../src/bson-order';

const lowId = new ObjectId('64b000000000000000000001');
const highId = new ObjectId('64b000000000000000000002');

describe('compareBsonScalars', () => {
  it.each<readonly [name: string, low: unknown, high: unknown]>([
    ['an unsigned Long by the signed number it is stored as', Long.MAX_UNSIGNED_VALUE, new Long(0)],
    ['numbers of different types', new Long(5), new Decimal128('5.1')],
    ['strings', 'a', 'b'],
    ['strings by their UTF-8 bytes', '\uffff', '\u{10000}'],
    ['a symbol and a string', new BSONSymbol('a'), 'b'],
    ['booleans', false, true],
    ['dates', new Date(-1), new Date(0)],
    ['ObjectIds', lowId, highId],
    [
      'timestamps with different digit counts',
      new Timestamp({ t: 2, i: 0 }),
      new Timestamp({ t: 10, i: 0 }),
    ],
    ['timestamps of one second', new Timestamp({ t: 1, i: 2 }), new Timestamp({ t: 1, i: 10 })],
    ['binaries by length first', new Uint8Array([9]), new Binary(new Uint8Array([1, 1]))],
    [
      'binaries by subtype before content',
      new Binary(new Uint8Array(16).fill(9), 0),
      new UUID('00112233-4455-6677-8899-aabbccddeeff'),
    ],
  ])('orders %s', (_name, low, high) => {
    expect([
      compareBsonScalars(low, high),
      compareBsonScalars(high, low),
      compareBsonScalars(low, low),
    ]).toEqual([-1, 1, 0]);
  });

  it('takes null for equal to null', () => {
    expect(compareBsonScalars(null, null)).toBe(0);
  });

  it.each<readonly [left: unknown, right: unknown]>([
    [null, new Date(0)],
    [undefined, new Date(0)],
    [[], new Date(0)],
    [{}, new Date(0)],
    [0, new Date(0)],
    [new Date(Number.NaN), new Date(0)],
    ['5', 5],
    [Number.NaN, new Double(1)],
    [new UUID('00112233-4455-6677-8899-aabbccddeeff'), lowId],
    [new Timestamp({ t: 1, i: 0 }), new Date(0)],
    [[1], [2]],
    [{ a: 1 }, { a: 2 }],
    [/a/, /b/],
    [new Code('a'), new Code('b')],
    [new MinKey(), new MaxKey()],
  ])('gives no order to %s and %s', (left, right) => {
    expect(compareBsonScalars(left, right)).toBeUndefined();
  });
});
