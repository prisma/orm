import { BigDecimal } from '@internal/type-implementations/big-decimal';
import { Decimal128 } from 'bson';
import { describe, expect, it } from 'vitest';
import {
  MONGO_DECIMAL128_BIGDECIMAL_CODEC_ID,
  MONGO_DECIMAL128_CODEC_ID,
} from '../src/core/codec-ids';
import { mongoDecimal128BigDecimalCodec, mongoDecimal128Codec } from '../src/core/codecs';
import { toContractJson } from './contract-json';

const zeros = (count: number) => '0'.repeat(count);

const LONGEST_TEXT_BSON_READS = 6999;
const longestAccepted = `0.5${zeros(LONGEST_TEXT_BSON_READS - 4)}1`;
const shortestRefused = `0.5${zeros(LONGEST_TEXT_BSON_READS - 3)}1`;

const refusalOf = (error: unknown, codecId: string) =>
  error instanceof Error ? error.message.replaceAll(codecId, '<codec>') : String(error);

const outcome = async (write: () => Promise<Decimal128>, codecId: string) =>
  write().then(
    (written) => ({ written: written.toString() }),
    (error: unknown) => ({ refused: refusalOf(error, codecId) }),
  );

const contractOutcome = (write: () => unknown, codecId: string) => {
  try {
    return { written: write() };
  } catch (error) {
    return { refused: refusalOf(error, codecId) };
  }
};

describe('the longest decimal text the bson library reads', () => {
  it('is 6999 characters, which the BigDecimal codec writes, and it refuses the next length', async () => {
    const refusedForLength = (text: string) => {
      try {
        Decimal128.fromString(text);
        return false;
      } catch (error) {
        return error instanceof Error && error.message.endsWith('not a valid Decimal128 string');
      }
    };
    expect({
      lengths: [longestAccepted.length, shortestRefused.length],
      bsonRefusesForLength: [refusedForLength(longestAccepted), refusedForLength(shortestRefused)],
      atLimit: await outcome(
        () => mongoDecimal128BigDecimalCodec.toWire(new BigDecimal(longestAccepted), {}),
        MONGO_DECIMAL128_BIGDECIMAL_CODEC_ID,
      ),
      pastLimit:
        'refused' in
        (await outcome(
          () => mongoDecimal128BigDecimalCodec.toWire(new BigDecimal(shortestRefused), {}),
          MONGO_DECIMAL128_BIGDECIMAL_CODEC_ID,
        )),
    }).toEqual({
      lengths: [6999, 7000],
      bsonRefusesForLength: [false, true],
      atLimit: { written: '0.5000000000000000000000000000000000' },
      pastLimit: true,
    });
  });
});

describe('the two Decimal128 codecs', () => {
  it.each([
    ['the largest value', `9.${'9'.repeat(33)}e6144`],
    ['the smallest negative value', `-9.${'9'.repeat(33)}e6144`],
    ['1E+6145', '1e6145'],
    ['the smallest positive value', '1e-6176'],
    ['1E-6177', '1e-6177'],
    ['1.5E-6176', '1.5e-6176'],
    ['34 significant digits', '1234567890123456789012345678901234'],
    ['35 significant digits', '12345678901234567890123456789012345'],
    ['35 significant digits ending in 0', '1234567890123456789012345678901234.0'],
    ['1.{35 zeros}1E-6141', `1.${zeros(35)}1e-6141`],
    ['0.5 followed by 6175 zeros and a 1', `0.5${zeros(6175)}1`],
    ['1.23456789012345678901234567890123401E-6142', '1.23456789012345678901234567890123401e-6142'],
    ['1 followed by 6176 zeros after the point and a 1', `1.${zeros(6176)}1`],
    ['the longest text the bson library reads', longestAccepted],
    ['the shortest text it refuses for length', shortestRefused],
    ['the longest negative text it reads', `-0.5${zeros(LONGEST_TEXT_BSON_READS - 5)}1`],
    [
      'the shortest negative text it refuses for length',
      `-0.5${zeros(LONGEST_TEXT_BSON_READS - 4)}1`,
    ],
    ['an integer of 6999 digits', `1${zeros(6997)}1`],
  ])(
    'make the same decision about %s, with the same refusal, and store the same value',
    async (_label, text) => {
      const value = new BigDecimal(text);
      const written = value.toString();
      const bigDecimal = {
        wire: await outcome(
          () => mongoDecimal128BigDecimalCodec.toWire(value, {}),
          MONGO_DECIMAL128_BIGDECIMAL_CODEC_ID,
        ),
        contract: contractOutcome(
          () => toContractJson(mongoDecimal128BigDecimalCodec, value),
          MONGO_DECIMAL128_BIGDECIMAL_CODEC_ID,
        ),
      };
      const decimalText = {
        wire: await outcome(
          () => mongoDecimal128Codec.toWire(written, {}),
          MONGO_DECIMAL128_CODEC_ID,
        ),
        contract: contractOutcome(
          () => toContractJson(mongoDecimal128Codec, written),
          MONGO_DECIMAL128_CODEC_ID,
        ),
      };
      expect(bigDecimal).toEqual(decimalText);
    },
  );
});
