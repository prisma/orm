import { BigNumber } from '@internal/type-implementations/big-number';
import { Decimal128 } from 'bson';
import { describe, expect, it } from 'vitest';
import { mongoDecimal128BigNumberCodec, mongoDecimal128Codec } from '../src/core/codecs';
import { fromContractJson, toContractJson } from './contract-json';

const codec = mongoDecimal128BigNumberCodec;
const wrongTyped = (value: unknown): never => value as never;

const THIRTY_FOUR_DIGITS = '-1234567890123456789012345678901.234';
const THIRTY_FIVE_DIGITS = '12345678901234567890123456789012345';

const read = async (stored: string) => {
  const value = await codec.fromWire(Decimal128.fromString(stored), {});
  return { instanceOfBigNumber: value instanceof BigNumber, text: value.toFixed() };
};

describe('mongo/decimal128-bignumber@1', () => {
  it('reads a Decimal128 of 34 significant digits as a BigNumber without losing one', async () => {
    expect(await read(THIRTY_FOUR_DIGITS)).toEqual({
      instanceOfBigNumber: true,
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
    expect(await read(stored)).toEqual({ instanceOfBigNumber: true, text: plain });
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
      negativeZero: { instanceOfBigNumber: true, text: '0' },
      trailingZeros: { instanceOfBigNumber: true, text: '1.5' },
    });
  });

  it('writes a BigNumber as a Decimal128 of the same value, 34 digits and NaN and the infinities included', async () => {
    const written = async (text: string) =>
      (await codec.toWire(new BigNumber(text), {})).toString();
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
    expect((await codec.toWire(new BigNumber(value), {})).toString()).toBe(stored);
  });

  it.each([
    ['35 significant digits', THIRTY_FIVE_DIGITS, 'inexact rounding'],
    ['an exponent past the largest', '1e6145', 'overflow'],
    ['an exponent past the smallest', '1e-6177', 'exponent underflow'],
  ])('leaves the refusal of mongo/decimal128@1 for %s as it was', async (_label, value, detail) => {
    const plain = new BigNumber(value).toFixed();
    await expect(mongoDecimal128Codec.toWire(plain, {})).rejects.toThrow(
      `mongo/decimal128@1 value cannot be stored as a Decimal128 exactly: "${plain}" is not a valid Decimal128 string - ${detail}`,
    );
  });

  it('refuses a value of 35 significant digits with the refusal of mongo/decimal128@1, naming its own codec', async () => {
    await expect(codec.toWire(new BigNumber(THIRTY_FIVE_DIGITS), {})).rejects.toMatchObject({
      code: 'RUNTIME.ENCODE_FAILED',
      message: `mongo/decimal128-bignumber@1 value cannot be stored as a Decimal128 exactly: "${THIRTY_FIVE_DIGITS}" is not a valid Decimal128 string - inexact rounding`,
    });
  });

  it.each([
    ['a string', '12.50'],
    ['a number', 12.5],
    ['a bigint', 12n],
  ])('refuses %s, naming what to pass instead', async (received, value) => {
    await expect(codec.toWire(wrongTyped(value), {})).rejects.toMatchObject({
      code: 'RUNTIME.ENCODE_FAILED',
      message: `Codec 'mongo/decimal128-bignumber@1' writes a BigNumber, but received ${received}.`,
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Pass a BigNumber imported from @prisma/orm-mongo/bson, such as new BigNumber("12.50"), or author the field as Decimal(as: string) to write decimal text.',
        },
      ],
    });
  });

  it('refuses a wire value that is not a Decimal128, as mongo/decimal128@1 does', async () => {
    await expect(codec.fromWire(wrongTyped(1.5), {})).rejects.toThrow(
      'mongo/decimal128-bignumber@1 wire value must be a Decimal128',
    );
  });

  it('stores a BigNumber as the decimal text mongo/decimal128@1 stores, and reads it back', () => {
    expect({
      stored: toContractJson(codec, new BigNumber('-0.015')),
      read: fromContractJson(codec, '1.50').toFixed(),
    }).toEqual({ stored: toContractJson(mongoDecimal128Codec, '-0.015'), read: '1.5' });
  });
});
