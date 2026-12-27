import type { CodecInstanceContext } from '@internal/framework-components/codec';
import { CastExpr, ColumnRef } from '@internal/sql-relational-core/ast';
import { BigNumber } from '@internal/type-implementations/big-number';
import { describe, expect, it } from 'vitest';
import { PG_NUMERIC_BIGNUMBER_CODEC_ID } from '../src/core/codec-ids';
import { pgNumericBigNumberDescriptor, pgNumericDescriptor } from '../src/core/codecs';
import { fromContractJson, toContractJson } from './contract-json';

const instanceCtx: CodecInstanceContext = { name: 'test' };

const wrongTyped = (value: unknown): never => value as never;

const manyDigits = '-123456789012345678901234567890.123456789012345678901234567891';

describe('pg/numeric-bignumber@1', () => {
  const codec = pgNumericBigNumberDescriptor.factory({})(instanceCtx);

  describe('decode', () => {
    it('reads numeric text with more than 20 significant digits without losing one', async () => {
      const value = await codec.fromWire(manyDigits, {});
      expect({ instanceOfBigNumber: value instanceof BigNumber, text: value.toFixed() }).toEqual({
        instanceOfBigNumber: true,
        text: manyDigits,
      });
    });

    it('reads NaN as a BigNumber that is NaN', async () => {
      expect((await codec.fromWire('NaN', {})).isNaN()).toBe(true);
    });

    it.each([
      ['Infinity', false],
      ['-Infinity', true],
    ])('reads %s as an infinity', async (wire, negative) => {
      const value = await codec.fromWire(wire, {});
      expect({ finite: value.isFinite(), negative: value.isNegative() }).toEqual({
        finite: false,
        negative,
      });
    });

    it('reads 12.50 as a value equal to 12.5', async () => {
      expect((await codec.fromWire('12.50', {})).eq(new BigNumber('12.5'))).toBe(true);
    });
  });

  describe('encode', () => {
    it('writes every digit of a BigNumber as decimal text', async () => {
      expect(await codec.toWire(new BigNumber(manyDigits), {})).toBe(manyDigits);
    });

    it.each(['NaN', 'Infinity', '-Infinity'])('writes %s as its name', async (text) => {
      expect(await codec.toWire(new BigNumber(text), {})).toBe(text);
    });

    it.each([
      ['a string', '12.50'],
      ['a number', 12.5],
      ['a bigint', 12n],
    ])('refuses %s, naming what to pass instead', async (received, value) => {
      await expect(codec.toWire(wrongTyped(value), {})).rejects.toMatchObject({
        code: 'RUNTIME.ENCODE_FAILED',
        message: `Codec 'pg/numeric-bignumber@1' writes a BigNumber, but received ${received}.`,
        nextActions: [
          {
            kind: 'user-choice',
            label:
              'Pass a BigNumber imported from @prisma/orm-postgres/runtime, such as new BigNumber("12.50"), or author the field as Decimal(as: string) to write decimal text.',
          },
        ],
      });
    });
  });

  it('writes the longest value a numeric holds, 131072 digits before the point and 16383 after', async () => {
    const longest = `${'9'.repeat(131072)}.${'9'.repeat(16383)}`;
    expect(await codec.toWire(new BigNumber(longest), {})).toBe(longest);
  });

  it('writes the smallest value a numeric holds, a 1 at the 16383rd place after the point', async () => {
    const smallest = `0.${'0'.repeat(16382)}1`;
    expect(await codec.toWire(new BigNumber(smallest), {})).toBe(smallest);
  });

  describe('contract JSON', () => {
    it('stores a BigNumber as the decimal text pg/numeric@1 stores', () => {
      const stringCodec = pgNumericDescriptor.factory({})(instanceCtx);
      expect(toContractJson(codec, new BigNumber('-0012.5'))).toEqual(
        toContractJson(stringCodec, '-12.5'),
      );
    });

    it('reads stored decimal text as a BigNumber', () => {
      expect(fromContractJson(codec, '12.50').eq(new BigNumber('12.5'))).toBe(true);
    });

    it('refuses to store a value of the wrong type', () => {
      expect(() => toContractJson(codec, wrongTyped('12.5'))).toThrow(
        "Codec 'pg/numeric-bignumber@1' writes a BigNumber, but received a string.",
      );
    });

    it('refuses a value the column precision excludes, as pg/numeric@1 does', () => {
      const scaled = pgNumericBigNumberDescriptor.factory({ precision: 3, scale: 1 })(instanceCtx);
      const stringScaled = pgNumericDescriptor.factory({ precision: 3, scale: 1 })(instanceCtx);
      const refusal =
        'pg/numeric JSON value must be a decimal string that numeric(3, 1) stores without rounding';
      expect(() => fromContractJson(scaled, '12345.6', { precision: 3, scale: 1 })).toThrow(
        refusal,
      );
      expect(() => fromContractJson(stringScaled, '12345.6', { precision: 3, scale: 1 })).toThrow(
        refusal,
      );
    });
  });

  it('projects a column as text in a JSON row, so no digit is read through a JSON number', () => {
    const expression = ColumnRef.of('t', 'amount');
    expect(
      pgNumericBigNumberDescriptor.projectJson(expression, {
        codecId: PG_NUMERIC_BIGNUMBER_CODEC_ID,
      }),
    ).toEqual(CastExpr.as(expression, 'text'));
  });
});
