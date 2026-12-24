import type { MongoCodec } from '@internal/mongo-codec';
import type { BsonInputValue } from '@internal/mongo-value';
import { ObjectId as OtherObjectId } from 'bson';
import {
  BSON,
  BSONSymbol,
  Code,
  Decimal128,
  Double,
  Int32,
  Long,
  ObjectId,
  Timestamp,
} from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  mongoBooleanCodec,
  mongoBsonCodec,
  mongoDateCodec,
  mongoDoubleCodec,
  mongoInt32Codec,
  mongoInt64Codec,
  mongoInt64NumberCodec,
  mongoJsonCodec,
  mongoObjectIdCodec,
  mongoStringCodec,
  mongoVectorCodec,
} from '../src/core/codecs';
import {
  mongoDurationStringCodec,
  mongoTimeStringCodec,
  mongoTimeTemporalCodec,
} from '../src/core/date-time-codecs';

const HEX = '65f0000000000000000000a1';

const CLIENTS = {
  'the default options': {},
  'promoteValues: false': { promoteValues: false },
  'promoteLongs: false': { promoteLongs: false },
  'useBigInt64: true': { useBigInt64: true },
};

/** Reads `stored` as a client with `options` does, then through `codec`. */
function read(
  codec: Pick<MongoCodec, 'fromWire'>,
  stored: unknown,
  options: BSON.DeserializeOptions = {},
): Promise<unknown> {
  const { v } = BSON.deserialize(BSON.serialize({ v: stored }), options);
  return codec.fromWire(v, {});
}

describe.each(Object.entries(CLIENTS))('codecs read with %s', (_name, options) => {
  it.each([
    ['ObjectId', mongoObjectIdCodec, new ObjectId(HEX), HEX],
    ['String from a string', mongoStringCodec, 'a', 'a'],
    ['String from a symbol', mongoStringCodec, new BSONSymbol('a'), 'a'],
    ['Json from a symbol', mongoJsonCodec, new BSONSymbol('a'), 'a'],
    ['Time from a symbol', mongoTimeStringCodec, new BSONSymbol('09:30:00.000'), '09:30:00.000'],
    ['Duration', mongoDurationStringCodec, 'PT1H', 'PT1H'],
    ['Boolean', mongoBooleanCodec, true, true],
    ['Date', mongoDateCodec, new Date(5), new Date(5)],
    ['Float from a double', mongoDoubleCodec, new Double(1.5), 1.5],
    ['Float from an int', mongoDoubleCodec, new Int32(5), 5],
    ['Float from a long', mongoDoubleCodec, Long.fromNumber(2 ** 53 - 1), 2 ** 53 - 1],
    ['Int from an int', mongoInt32Codec, new Int32(-5), -5],
    ['Int from a whole double', mongoInt32Codec, new Double(5), 5],
    ['Int from a small long', mongoInt32Codec, Long.fromNumber(5), 5],
    ['BigInt from an int', mongoInt64Codec, new Int32(5), 5n],
    ['BigInt from a whole double', mongoInt64Codec, new Double(5), 5n],
    ['BigInt from a long', mongoInt64Codec, Long.fromBigInt(2n ** 60n), 2n ** 60n],
    ['BigInt(as: number) from an int', mongoInt64NumberCodec, new Int32(5), 5],
    ['BigInt(as: number) from a long', mongoInt64NumberCodec, Long.fromNumber(2 ** 40), 2 ** 40],
    [
      'Vector',
      mongoVectorCodec,
      [new Double(1.5), new Int32(2), Long.fromNumber(3), new Double(4)],
      [1.5, 2, 3, 4],
    ],
  ])('%s', async (_what, codec, stored, value) => {
    expect(await read(codec, stored, options)).toEqual(value);
  });

  it.each([
    ['ObjectId', mongoObjectIdCodec, HEX, `an ObjectId; received string "${HEX}"`],
    ['ObjectId', mongoObjectIdCodec, { a: 1 }, 'an ObjectId; received a document'],
    ['String', mongoStringCodec, new Int32(5), 'a string; received 5'],
    ['String', mongoStringCodec, new ObjectId(HEX), 'a string; received an objectId'],
    ['Boolean', mongoBooleanCodec, new Int32(1), 'a boolean; received 1'],
    ['Boolean', mongoBooleanCodec, 'true', 'a boolean; received string "true"'],
    [
      'Float',
      mongoDoubleCodec,
      '5',
      'a double, an int, or a long from -9007199254740991 to 9007199254740991; received string "5"',
    ],
    [
      'Float',
      mongoDoubleCodec,
      new Date(5),
      'a double, an int, or a long from -9007199254740991 to 9007199254740991; received a Date',
    ],
    [
      'Float',
      mongoDoubleCodec,
      Long.fromBigInt(2n ** 53n + 1n),
      'a double, an int, or a long from -9007199254740991 to 9007199254740991; received 9007199254740993',
    ],
    [
      'Float',
      mongoDoubleCodec,
      Decimal128.fromString('5.5'),
      'a double, an int, or a long from -9007199254740991 to 9007199254740991; received a decimal',
    ],
    [
      'Int',
      mongoInt32Codec,
      Long.fromNumber(2 ** 40),
      'a whole number from -2147483648 to 2147483647; received 1099511627776. A field of type BigInt(as: number) reads whole numbers up to 9007199254740991',
    ],
    [
      'Int',
      mongoInt32Codec,
      Long.fromBigInt(2n ** 60n),
      'a whole number from -2147483648 to 2147483647; received 1152921504606846976',
    ],
    ['Int', mongoInt32Codec, '5', 'a whole number from -2147483648 to 2147483647; received string'],
    ['BigInt', mongoInt64Codec, '5', 'a Long or a safe integer; received string "5"'],
    ['Vector', mongoVectorCodec, 'x', 'an array of numbers; received string "x"'],
    [
      'Vector',
      mongoVectorCodec,
      [new Double(1), 'x'],
      'an array of numbers; received one whose element 1 is string "x"',
    ],
    [
      'Vector',
      mongoVectorCodec,
      [new Double(1), null],
      'an array of numbers; received one whose element 1 is null',
    ],
  ])('%s refuses another value: %#', async (_type, codec, stored, message) => {
    await expect(read(codec, stored, options)).rejects.toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      message: expect.stringContaining(`wire value must be ${message}`),
    });
  });

  it.each([
    ['NaN', new Double(Number.NaN)],
    ['Infinity', new Double(Number.POSITIVE_INFINITY)],
    ['1e20', new Double(1e20)],
    ['a long past the safe integers', Long.fromBigInt(2n ** 60n)],
  ])(
    'Int does not recommend BigInt(as: number) for %s, which that type refuses too',
    async (_what, stored) => {
      await expect(read(mongoInt32Codec, stored, options)).rejects.toMatchObject({
        message: expect.not.stringContaining('BigInt'),
      });
    },
  );

  it('Bson reads a long as a Long at any depth, which its write takes', async () => {
    const long = Long.fromBigInt(2n ** 60n);
    const value = await read(
      mongoBsonCodec,
      { n: long, list: [long], code: new Code('f', { n: long }) },
      options,
    );
    expect(value).toEqual({ n: long, list: [long], code: new Code('f', { n: long }) });
    await expect(mongoBsonCodec.toWire(value as BsonInputValue, {})).resolves.toBeDefined();
  });

  it('Int says how to rewrite a fraction', async () => {
    await expect(read(mongoInt32Codec, new Double(5.5), options)).rejects.toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      message:
        'mongo/int32@1 wire value is the fractional double 5.5, and a 32-bit integer holds whole numbers only. Rewrite each such stored value as an int, rounded or cut off ({ $toInt: { $round: [<value>, 0] } }, or $trunc in place of $round), mapping over the list when the value sits in one.',
    });
  });

  it.each([
    ['text', '2024-01-01T00:00:00.000Z'],
    ['a timestamp', new Timestamp({ t: 1, i: 1 })],
    ['a number', new Double(5)],
  ])('Date refuses %s', async (_what, stored) => {
    await expect(read(mongoDateCodec, stored, options)).rejects.toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      message: expect.stringContaining('not a BSON date'),
    });
  });
});

describe('a stored time that is not in the form a write stores', () => {
  it.each([
    ['09:30', '09:30:00.000'],
    ['09:30:00', '09:30:00.000'],
    ['09:30:00.5', '09:30:00.500'],
    ['09:30:00.500000', '09:30:00.500'],
  ])('%s is refused by both codecs, and a write still takes it', async (text, stored) => {
    for (const codec of [mongoTimeStringCodec, mongoTimeTemporalCodec]) {
      await expect(read(codec, text)).rejects.toMatchObject({
        code: 'RUNTIME.DECODE_FAILED',
        message: `Codec '${codec.id}' cannot read "${text}": a write stores this value as "${stored}", and a filter looks for that text. Rewrite the stored text in that form.`,
      });
    }
    expect(await mongoTimeStringCodec.toWire(text, {})).toBe(stored);
  });

  it('a duration is stored as written, so each spelling is read', async () => {
    expect(await read(mongoDurationStringCodec, 'PT60M')).toBe('PT60M');
  });
});

describe('codecs read a value the driver made', () => {
  it('an ObjectId of another load of bson', async () => {
    expect(await mongoObjectIdCodec.fromWire(new OtherObjectId(HEX), {})).toBe(HEX);
  });

  it('refuse a date outside the range of a Date, which no write can store', async () => {
    await expect(mongoDateCodec.fromWire(new Date(Number.NaN), {})).rejects.toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
    });
  });

  it('return a vector of numbers as the array the driver read', async () => {
    const vector = [1, 2.5];
    expect(await mongoVectorCodec.fromWire(vector, {})).toBe(vector);
  });
});

describe('a stored document with a _bsontype key', () => {
  it.each([
    ['String', mongoStringCodec, 'BSONSymbol'],
    ['Float', mongoDoubleCodec, 'Double'],
    ['Int', mongoInt32Codec, 'Int32'],
    ['BigInt', mongoInt64Codec, 'Long'],
    ['ObjectId', mongoObjectIdCodec, 'ObjectId'],
  ])('is refused as a document by %s', async (_type, codec, _bsontype) => {
    await expect(codec.fromWire({ _bsontype } as never, {})).rejects.toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      message: expect.stringContaining('received a document'),
    });
  });
});
