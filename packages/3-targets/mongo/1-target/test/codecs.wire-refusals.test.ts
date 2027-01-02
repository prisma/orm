import type { MongoCodec } from '@internal/mongo-codec';
import { ObjectId as OtherObjectId } from 'bson';
import { Binary, BSON, Code, Decimal128, Double, Int32, Long, ObjectId, Timestamp } from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  mongoBinaryCodec,
  mongoBooleanCodec,
  mongoBsonCodec,
  mongoDateCodec,
  mongoDecimal128BigNumberCodec,
  mongoDecimal128Codec,
  mongoDoubleCodec,
  mongoInt32Codec,
  mongoInt64Codec,
  mongoInt64NumberCodec,
  mongoJsonCodec,
  mongoObjectIdCodec,
  mongoStringCodec,
  mongoUuidCodec,
  mongoVectorCodec,
} from '../src/core/codecs';
import {
  mongoDateInstantCodec,
  mongoDateInstantStringCodec,
  mongoDateStringCodec,
  mongoDateTemporalCodec,
  mongoDurationStringCodec,
  mongoTimeStringCodec,
  mongoTimeTemporalCodec,
} from '../src/core/date-time-codecs';

const HEX = '65f0000000000000000000a1';
const INT = 'a whole number from -2147483648 to 2147483647';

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
    ['String', mongoStringCodec, 'a', 'a'],
    ['Boolean', mongoBooleanCodec, true, true],
    ['Date', mongoDateCodec, new Date(5), new Date(5)],
    ['Float from a double', mongoDoubleCodec, new Double(1.5), 1.5],
    ['Float from an int', mongoDoubleCodec, new Int32(5), 5],
    ['Float from a long', mongoDoubleCodec, Long.fromBigInt(2n ** 60n), 2 ** 60],
    ['Int from an int', mongoInt32Codec, new Int32(-5), -5],
    ['Int from a whole double', mongoInt32Codec, new Double(5), 5],
    ['Int from a long', mongoInt32Codec, Long.fromNumber(5), 5],
    ['BigInt from an int', mongoInt64Codec, new Int32(5), 5n],
    ['BigInt from a whole double', mongoInt64Codec, new Double(5), 5n],
    ['BigInt from a long', mongoInt64Codec, Long.fromBigInt(2n ** 60n), 2n ** 60n],
    ['BigInt(as: number) from an int', mongoInt64NumberCodec, new Int32(5), 5],
    ['BigInt(as: number) from a whole double', mongoInt64NumberCodec, new Double(5), 5],
    ['BigInt(as: number) from a long', mongoInt64NumberCodec, Long.fromNumber(2 ** 40), 2 ** 40],
    ['Vector', mongoVectorCodec, [new Double(1.5), new Int32(2), Long.fromNumber(3)], [1.5, 2, 3]],
  ])('%s', async (_what, codec, stored, value) => {
    expect(await read(codec, stored, options)).toEqual(value);
  });

  it.each([
    ['ObjectId', mongoObjectIdCodec, HEX, 'an ObjectId; received a string'],
    ['ObjectId', mongoObjectIdCodec, { a: 1 }, 'an ObjectId; received a document'],
    ['String', mongoStringCodec, new ObjectId(HEX), 'a string; received a BSON objectId'],
    ['String', mongoStringCodec, [HEX], 'a string; received an array'],
    ['Boolean', mongoBooleanCodec, 'true', 'a boolean; received a string'],
    ['Date', mongoDateCodec, '2024-01-01T00:00:00.000Z', 'a BSON date; received a string'],
    [
      'Date',
      mongoDateCodec,
      new Timestamp({ t: 1, i: 1 }),
      'a BSON date; received a BSON timestamp',
    ],
    ['Float', mongoDoubleCodec, '5', 'a number; received a string'],
    [
      'Float',
      mongoDoubleCodec,
      Long.fromBigInt(2n ** 53n + 1n),
      'a number; received a BSON long that a double would round',
    ],
    ['Float', mongoDoubleCodec, Decimal128.fromString('5'), 'a number; received a BSON decimal'],
    ['Int', mongoInt32Codec, new Double(5.5), `${INT}; received a number with a fraction`],
    ['Int', mongoInt32Codec, new Double(2 ** 31), `${INT}; received a number outside the range`],
    ['Int', mongoInt32Codec, Long.fromBigInt(2n ** 60n), `${INT}; received a number outside`],
    ['Int', mongoInt32Codec, new Double(Number.NaN), `${INT}; received a number outside`],
    ['Int', mongoInt32Codec, Decimal128.fromString('5'), `${INT}; received a BSON decimal`],
    ['BigInt', mongoInt64Codec, Decimal128.fromString('5'), 'a Long or a safe integer'],
    ['Decimal', mongoDecimal128Codec, new Int32(5), 'a Decimal128'],
    ['Vector', mongoVectorCodec, 'x', 'an array of numbers; received a string'],
    ['Vector', mongoVectorCodec, new Binary(), 'an array of numbers; received a BSON binData'],
    [
      'Vector',
      mongoVectorCodec,
      [new Double(1), null],
      'an array of numbers; received an array whose element 1 is null',
    ],
  ])('%s refuses another value: %#', async (_type, codec, stored, message) => {
    await expect(read(codec, stored, options)).rejects.toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      message: expect.stringContaining(`wire value must be ${message}`),
    });
  });

  it('Bson reads a long as a Long at any depth', async () => {
    const long = Long.fromBigInt(2n ** 60n);
    const stored = { n: long, list: [long], code: new Code('f', { n: long }) };
    expect(await read(mongoBsonCodec, stored, options)).toEqual(stored);
  });
});

describe('codecs read a value the driver made', () => {
  it('names the number type only when the driver hands it over', async () => {
    await expect(read(mongoStringCodec, new Int32(5))).rejects.toMatchObject({
      message: expect.stringContaining('received a number'),
    });
    await expect(
      read(mongoStringCodec, new Int32(5), { promoteValues: false }),
    ).rejects.toMatchObject({ message: expect.stringContaining('received a BSON int') });
  });

  it('an ObjectId of another load of bson', async () => {
    expect(await mongoObjectIdCodec.fromWire(new OtherObjectId(HEX), {})).toBe(HEX);
  });

  it('refuses a date that a JavaScript Date cannot hold', async () => {
    await expect(mongoDateCodec.fromWire(new Date(Number.NaN), {})).rejects.toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      message: expect.stringContaining('outside the range of a JavaScript Date'),
    });
  });

  it.each([
    ['Float', mongoDoubleCodec, 'Double'],
    ['Int', mongoInt32Codec, 'Int32'],
    ['BigInt', mongoInt64Codec, 'Long'],
    ['ObjectId', mongoObjectIdCodec, 'ObjectId'],
    ['Decimal', mongoDecimal128BigNumberCodec, 'Decimal128'],
    ['Decimal(as: string)', mongoDecimal128Codec, 'Decimal128'],
    ['Bytes', mongoBinaryCodec, 'Binary'],
    ['Uuid', mongoUuidCodec, 'Binary'],
  ])('%s refuses a stored document with a _bsontype key', async (_type, codec, _bsontype) => {
    const stored = { _bsontype, sub_type: 0 } as never;
    await expect(codec.fromWire(stored, {})).rejects.toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      message: expect.stringContaining('wire value must be '),
    });
  });
});

describe('a refusal holds no part of the stored value', () => {
  const secret = 'secret-4711';
  const secretBytes = new Binary(Buffer.from(secret), 5);
  const secretDate = new Date('4711-04-07T11:47:11.471Z');
  const fraction = 4711.4711;
  const large = Long.fromString('4711471147114711471');

  it.each<[string, Pick<MongoCodec, 'fromWire'>, readonly unknown[]]>([
    ['ObjectId', mongoObjectIdCodec, [secret]],
    ['Int', mongoInt32Codec, [secret, fraction, 47114711471, large]],
    ['BigInt', mongoInt64Codec, [secret, fraction, 4711e30]],
    ['BigInt(as: number)', mongoInt64NumberCodec, [secret, fraction, 4711e30, large]],
    ['Float', mongoDoubleCodec, [secret, large]],
    ['Decimal', mongoDecimal128BigNumberCodec, [secret, fraction]],
    ['Decimal(as: string)', mongoDecimal128Codec, [secret, fraction]],
    ['String', mongoStringCodec, [4711, { [secret]: secret }]],
    ['Boolean', mongoBooleanCodec, [secret]],
    ['Bytes', mongoBinaryCodec, [secret, secretBytes]],
    ['Uuid', mongoUuidCodec, [secret, secretBytes]],
    ['Vector', mongoVectorCodec, [[secret]]],
    ['Json', mongoJsonCodec, [new ObjectId(Buffer.from(`${secret}!`)), large]],
    ['DateTime', mongoDateCodec, [secret]],
    ['DateTime(as: string)', mongoDateInstantStringCodec, [secret]],
    ['DateTime(as: Temporal)', mongoDateInstantCodec, [secret]],
    ['Date(as: string)', mongoDateStringCodec, [secret, secretDate]],
    ['Date(as: Temporal)', mongoDateTemporalCodec, [secret, secretDate]],
    ['Time(as: string)', mongoTimeStringCodec, [secret, 4711]],
    ['Time(as: Temporal)', mongoTimeTemporalCodec, [secret, 4711]],
    ['Duration(as: string)', mongoDurationStringCodec, [secret, 4711]],
  ])('%s', async (_type, codec, refused) => {
    for (const stored of refused) {
      const error = await read(codec, stored).then(
        () => expect.unreachable('the read fails'),
        (failure: object) => failure,
      );
      expect(error).toMatchObject({ code: 'RUNTIME.DECODE_FAILED' });
      expect(error).not.toHaveProperty('cause');
      const { message } = error as { message: string };
      expect(`${message} ${JSON.stringify(error)}`).not.toMatch(/4711|secret/);
    }
  });
});
