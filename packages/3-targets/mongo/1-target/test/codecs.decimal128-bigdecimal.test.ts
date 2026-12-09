import { BigDecimal } from '@internal/type-implementations/big-decimal';
import { Decimal128 } from 'bson';
import { describe, expect, it } from 'vitest';
import { MONGO_DECIMAL128_BIGDECIMAL_CODEC_ID } from '../src/core/codec-ids';
import {
  mongoDecimal128BigDecimalCodec,
  mongoDecimal128Codec,
  mongoDescriptorById,
} from '../src/core/codecs';
import { fromContractJson, toContractJson } from './contract-json';

const codec = mongoDecimal128BigDecimalCodec;
const wrongTyped = (value: unknown): never => value as never;

class BigDecimalOfAnotherCopy {
  readonly _mantissa = 125n;
  readonly _exponent = -1;
  toString(): string {
    return '12.5';
  }
}
Object.defineProperty(BigDecimalOfAnotherCopy, 'name', { value: 'BigDecimal' });

const THIRTY_FOUR_DIGITS = '-1234567890123456789012345678901.234';
const THIRTY_FIVE_DIGITS = '12345678901234567890123456789012345';

const read = async (stored: string) => {
  const value = await codec.fromWire(Decimal128.fromString(stored), {});
  return { instanceOfBigDecimal: value instanceof BigDecimal, text: value.toString() };
};

describe('mongo/decimal128-bigdecimal@1', () => {
  it('is a codec of the decimal128 data type, as mongo/decimal128@1 is, that does not keep the written form', () => {
    const descriptor = mongoDescriptorById(MONGO_DECIMAL128_BIGDECIMAL_CODEC_ID);
    expect({
      dataType: descriptor?.dataType,
      traits: descriptor?.traits,
      keepsWrittenForm: descriptor?.keepsWrittenForm,
    }).toEqual({
      dataType: mongoDescriptorById('mongo/decimal128@1')?.dataType,
      traits: ['equality', 'order', 'numeric'],
      keepsWrittenForm: undefined,
    });
  });

  it('reads a Decimal128 of 34 significant digits as a BigDecimal without losing one', async () => {
    expect(await read(THIRTY_FOUR_DIGITS)).toEqual({
      instanceOfBigDecimal: true,
      text: THIRTY_FOUR_DIGITS,
    });
  });

  it.each([
    [
      'the largest Decimal128',
      '9.999999999999999999999999999999999E+6144',
      `9999999999999999999999999999999999${'0'.repeat(6111)}`,
    ],
    ['the largest exponent', '1E+6144', `1${'0'.repeat(6144)}`],
    ['the smallest exponent', '1E-6176', `0.${'0'.repeat(6175)}1`],
    ['a positive exponent', '1E+25', `1${'0'.repeat(25)}`],
    ['a negative exponent', '1.23E-5', '0.0000123'],
  ])('reads %s, printed with an exponent, exactly', async (_label, stored, plain) => {
    expect(await read(stored)).toEqual({ instanceOfBigDecimal: true, text: plain });
  });

  it('reads NaN, both infinities, negative zero and trailing zeros', async () => {
    const nan = await codec.fromWire(Decimal128.fromString('NaN'), {});
    const positive = await codec.fromWire(Decimal128.fromString('Infinity'), {});
    const negative = await codec.fromWire(Decimal128.fromString('-Infinity'), {});
    expect({
      nan: nan.isNaN(),
      positive: [positive.isFinite(), positive.isNegative()],
      negative: [negative.isFinite(), negative.isNegative()],
      negativeZero: await read('-0'),
      trailingZeros: await read('1.50'),
    }).toEqual({
      nan: true,
      positive: [false, false],
      negative: [false, true],
      negativeZero: { instanceOfBigDecimal: true, text: '0' },
      trailingZeros: { instanceOfBigDecimal: true, text: '1.5' },
    });
  });

  it('writes a BigDecimal as a Decimal128 of the same value, 34 digits and NaN and the infinities included', async () => {
    const written = async (text: string) =>
      (await codec.toWire(new BigDecimal(text), {})).toString();
    expect([
      await written(THIRTY_FOUR_DIGITS),
      await written('NaN'),
      await written('Infinity'),
      await written('-Infinity'),
      await written('1.50'),
    ]).toEqual([THIRTY_FOUR_DIGITS, 'NaN', 'Infinity', '-Infinity', '1.5']);
  });

  it.each([
    ['the largest exponent', '1e6144', '1.000000000000000000000000000000000E+6144'],
    [
      '34 digits at the largest exponent',
      '9.999999999999999999999999999999999e6144',
      '9.999999999999999999999999999999999E+6144',
    ],
    ['the smallest exponent', '1e-6176', '1E-6176'],
  ])('writes %s, which a Decimal128 holds exactly', async (_label, value, stored) => {
    expect((await codec.toWire(new BigDecimal(value), {})).toString()).toBe(stored);
  });

  it.each([
    ['35 significant digits', THIRTY_FIVE_DIGITS, 'inexact rounding'],
    ['an exponent past the largest', '1e6145', 'overflow'],
    ['an exponent past the smallest', '1e-6177', 'exponent underflow'],
  ])('leaves the refusal of mongo/decimal128@1 for %s as it was', async (_label, value, detail) => {
    const plain = new BigDecimal(value).toString();
    await expect(mongoDecimal128Codec.toWire(plain, {})).rejects.toThrow(
      `mongo/decimal128@1 value cannot be stored as a Decimal128 exactly: "${plain}" is not a valid Decimal128 string - ${detail}`,
    );
  });

  const DIGITS = 'it has 35 significant digits, more than the 34 a Decimal128 holds';
  const LARGEST = 'its magnitude is 1E+6145 or more';
  const SMALLEST = 'it has a digit at a place below 1E-6176';

  it.each([
    ['35 significant digits', THIRTY_FIVE_DIGITS, THIRTY_FIVE_DIGITS, DIGITS],
    ['an exponent past the largest', '1e6145', '1E+6145', LARGEST],
    ['an exponent past the smallest', '1e-6177', '1E-6177', SMALLEST],
    ['two digits whose last is past the smallest exponent', '1.5e-6176', '1.5E-6176', SMALLEST],
    [
      '35 significant digits past the smallest exponent',
      '12345678901234567890123456789012345e-6200',
      '1.2345678901234567890123456789012345E-6166',
      `${DIGITS}; ${SMALLEST}`,
    ],
  ])(
    'refuses %s, saying which limit of a Decimal128 the BigDecimal breaks',
    async (_label, value, shown, broken) => {
      await expect(codec.toWire(new BigDecimal(value), {})).rejects.toMatchObject({
        code: 'RUNTIME.ENCODE_FAILED',
        message: `Codec 'mongo/decimal128-bigdecimal@1' cannot write the BigDecimal ${shown} as a Decimal128: ${broken}.`,
        why: 'A Decimal128 holds at most 34 significant digits, with no digit at a place below 1E-6176 and a magnitude of at most 9.999999999999999999999999999999999E+6144, and the codec writes the BigDecimal only as a Decimal128.',
        fix: 'Pass a BigDecimal of at most 34 significant digits, with no digit at a place below 1E-6176 and a magnitude of at most 9.999999999999999999999999999999999E+6144.',
        meta: { codecId: MONGO_DECIMAL128_BIGDECIMAL_CODEC_ID, received: shown },
      });
    },
  );

  it.each([
    ['at the largest exponent', '1e6145'],
    ['at the smallest exponent', '1e-6177'],
    ['of 10000 significant digits', `1.${'7'.repeat(9999)}`],
  ])('keeps the refusal of a value %s short', async (_label, value) => {
    const refusal = await codec.toWire(new BigDecimal(value), {}).then(
      () => undefined,
      (error: Error) => error.message,
    );
    expect(refusal?.length).toBeLessThanOrEqual(300);
  });

  describe('a value whose text the bson library would refuse for its length', () => {
    const refusalOf = (shown: string, length: number) =>
      `Codec 'mongo/decimal128-bigdecimal@1' cannot write the BigDecimal ${shown} as a Decimal128: its decimal text is ${length} characters long, and the bson library reads at most 6999.`;
    const huge: readonly (readonly [string, () => BigDecimal, string, number])[] = [
      ['1e100000000', () => new BigDecimal('1e100000000'), '1E+100000000', 100000001],
      ['1e-100000000', () => new BigDecimal('1e-100000000'), '1E-100000000', 100000002],
      [
        '10 to the power 1000000000',
        () => new BigDecimal(10).pow(1000000000),
        '1E+1000000000',
        1000000001,
      ],
    ];

    it.each(huge)('refuses %s without printing it', async (_label, make, shown, length) => {
      const started = Date.now();
      await expect(codec.toWire(make(), {})).rejects.toMatchObject({
        code: 'RUNTIME.ENCODE_FAILED',
        message: refusalOf(shown, length),
        why: 'The codec writes a BigDecimal as decimal text through the bson library, which refuses text of 7000 characters or more, and a Decimal128 holds no value whose text is that long.',
        fix: 'Pass a BigDecimal of at most 34 significant digits, with no digit at a place below 1E-6176 and a magnitude of at most 9.999999999999999999999999999999999E+6144.',
        meta: { codecId: MONGO_DECIMAL128_BIGDECIMAL_CODEC_ID, received: shown },
      });
      expect(Date.now() - started).toBeLessThan(1000);
    });

    it.each(huge)(
      'refuses %s in the contract without printing it',
      (_label, make, shown, length) => {
        expect(() => toContractJson(codec, make())).toThrow(refusalOf(shown, length));
      },
    );

    it('refuses a value that breaks all three limits of a Decimal128 in at most 300 characters', async () => {
      const value = new BigDecimal('1e6145').plus(new BigDecimal('1e-6177'));
      const refusal = await codec.toWire(value, {}).then(
        () => 'written',
        (error: Error) => error.message,
      );
      expect({ refusal, short: refusal.length <= 300 }).toEqual({
        refusal: refusalOf('1.0000000000000000000000000000000000…E+6145', 12324),
        short: true,
      });
    });
  });

  it.each([
    ['a string', '12.50'],
    ['a number', 12.5],
    ['a bigint', 12n],
  ])('refuses %s, naming what to pass instead', async (received, value) => {
    await expect(codec.toWire(wrongTyped(value), {})).rejects.toMatchObject({
      code: 'RUNTIME.ENCODE_FAILED',
      message: `Codec 'mongo/decimal128-bigdecimal@1' writes a BigDecimal, but received ${received}.`,
      fix: 'Pass a BigDecimal imported from @prisma/orm-mongo/bson, such as new BigDecimal("12.50"), or author the field as Decimal(as: string) to write decimal text.',
    });
  });

  it('refuses a BigDecimal of another installed copy, naming where to import it from', async () => {
    await expect(codec.toWire(wrongTyped(new BigDecimalOfAnotherCopy()), {})).rejects.toMatchObject(
      {
        code: 'RUNTIME.ENCODE_FAILED',
        message:
          "Codec 'mongo/decimal128-bigdecimal@1' received a BigDecimal from another installed copy of @formatjs/bigdecimal than the one Prisma reads and writes.",
        fix: 'Import BigDecimal from @prisma/orm-mongo/bson and make the value with it.',
      },
    );
  });

  it('refuses a wire value that is not a Decimal128, as mongo/decimal128@1 does', async () => {
    await expect(codec.fromWire(wrongTyped(1.5), {})).rejects.toThrow(
      'mongo/decimal128-bigdecimal@1 wire value must be a Decimal128',
    );
  });

  it('stores a BigDecimal as the decimal text mongo/decimal128@1 stores, and reads it back', () => {
    expect({
      stored: toContractJson(codec, new BigDecimal('-0.015')),
      read: fromContractJson(codec, '1.50').toString(),
    }).toEqual({ stored: toContractJson(mongoDecimal128Codec, '-0.015'), read: '1.5' });
  });
});
