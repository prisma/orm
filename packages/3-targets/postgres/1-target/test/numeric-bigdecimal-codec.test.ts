import type { CodecInstanceContext } from '@internal/framework-components/codec';
import { CastExpr, ColumnRef } from '@internal/sql-relational-core/ast';
import { BigDecimal } from '@internal/type-implementations/big-decimal';
import { describe, expect, it } from 'vitest';
import { PG_NUMERIC_BIGDECIMAL_CODEC_ID } from '../src/core/codec-ids';
import {
  pgNumericBigDecimalColumn,
  pgNumericBigDecimalDescriptor,
  pgNumericDescriptor,
} from '../src/core/codecs';
import { fromContractJson, toContractJson } from './contract-json';

const instanceCtx: CodecInstanceContext = { name: 'test' };

const wrongTyped = (value: unknown): never => value as never;

class BigDecimalOfAnotherCopy {
  readonly _mantissa = 125n;
  readonly _exponent = -1;
  toString(): string {
    return '12.5';
  }
}
Object.defineProperty(BigDecimalOfAnotherCopy, 'name', { value: 'BigDecimal' });

const manyDigits = '-123456789012345678901234567890.123456789012345678901234567891';

describe('pg/numeric-bigdecimal@1', () => {
  const codec = pgNumericBigDecimalDescriptor.factory({})(instanceCtx);

  it('is a codec of the numeric data type, as pg/numeric@1 is', () => {
    expect({
      codecId: pgNumericBigDecimalDescriptor.codecId,
      dataType: pgNumericBigDecimalDescriptor.dataType,
      traits: pgNumericBigDecimalDescriptor.traits,
      jsonType: pgNumericBigDecimalDescriptor.jsonType,
      keepsWrittenForm: pgNumericBigDecimalDescriptor.keepsWrittenForm,
    }).toEqual({
      codecId: PG_NUMERIC_BIGDECIMAL_CODEC_ID,
      dataType: pgNumericDescriptor.dataType,
      traits: ['equality', 'order', 'numeric'],
      jsonType: 'string',
      keepsWrittenForm: undefined,
    });
  });

  describe('decode', () => {
    it('reads numeric text with more than 20 significant digits without losing one', async () => {
      const value = await codec.fromWire(manyDigits, {});
      expect({ instanceOfBigDecimal: value instanceof BigDecimal, text: value.toString() }).toEqual(
        {
          instanceOfBigDecimal: true,
          text: manyDigits,
        },
      );
    });

    it('reads NaN as a BigDecimal that is NaN', async () => {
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
      expect((await codec.fromWire('12.50', {})).eq(new BigDecimal('12.5'))).toBe(true);
    });

    it('refuses text that is not a numeric value', async () => {
      await expect(codec.fromWire('twelve', {})).rejects.toMatchObject({
        code: 'RUNTIME.DECODE_FAILED',
        message: expect.stringContaining('"twelve"'),
      });
    });
  });

  describe('encode', () => {
    it('writes every digit of a BigDecimal as decimal text', async () => {
      expect(await codec.toWire(new BigDecimal(manyDigits), {})).toBe(manyDigits);
    });

    it.each(['NaN', 'Infinity', '-Infinity'])('writes %s as its name', async (text) => {
      expect(await codec.toWire(new BigDecimal(text), {})).toBe(text);
    });

    it.each([
      ['a string', '12.50'],
      ['a number', 12.5],
      ['a bigint', 12n],
    ])('refuses %s, naming what to pass instead', async (received, value) => {
      await expect(codec.toWire(wrongTyped(value), {})).rejects.toMatchObject({
        code: 'RUNTIME.ENCODE_FAILED',
        message: `Codec 'pg/numeric-bigdecimal@1' writes a BigDecimal, but received ${received}.`,
        fix: 'Pass a BigDecimal imported from @prisma/orm-postgres/runtime, such as new BigDecimal("12.50"), or author the field as Decimal(as: string) to write decimal text.',
      });
    });

    it('refuses a BigDecimal of another installed copy, naming where to import it from', async () => {
      await expect(
        codec.toWire(wrongTyped(new BigDecimalOfAnotherCopy()), {}),
      ).rejects.toMatchObject({
        code: 'RUNTIME.ENCODE_FAILED',
        message: `Codec 'pg/numeric-bigdecimal@1' received a BigDecimal from another installed copy of @formatjs/bigdecimal than the one Prisma reads and writes.`,
        fix: 'Import BigDecimal from @prisma/orm-postgres/runtime and make the value with it.',
      });
    });
  });

  describe('a value longer than a numeric holds', () => {
    const refusal = (shown: string, integerDigits: number, fractionDigits: number) => ({
      code: 'RUNTIME.ENCODE_FAILED',
      message: `Codec 'pg/numeric-bigdecimal@1' cannot write the BigDecimal ${shown}: a PostgreSQL numeric holds at most 131072 digits before the point and 16383 after it, and this value has ${integerDigits} before the point and ${fractionDigits} after it.`,
      fix: 'Pass a BigDecimal of at most 131072 digits before the point and 16383 after it.',
    });
    const huge: readonly (readonly [string, () => BigDecimal, string, number, number])[] = [
      ['1e100000000', () => new BigDecimal('1e100000000'), '1E+100000000', 100000001, 0],
      ['1e-100000000', () => new BigDecimal('1e-100000000'), '1E-100000000', 0, 100000000],
      [
        '10 to the power 1000000000',
        () => new BigDecimal(10).pow(1000000000),
        '1E+1000000000',
        1000000001,
        0,
      ],
    ];

    it.each(huge)(
      'refuses %s on write without printing it',
      async (_label, make, shown, before, after) => {
        const started = Date.now();
        const written = codec.toWire(make(), {}).then(
          () => 'written',
          (error: Error & { fix?: string; code?: string }) => ({
            code: error.code,
            message: error.message,
            fix: error.fix,
          }),
        );
        expect({ refused: await written, quick: Date.now() - started < 1000 }).toEqual({
          refused: refusal(shown, before, after),
          quick: true,
        });
        expect(refusal(shown, before, after).message.length).toBeLessThanOrEqual(300);
      },
    );

    it.each(huge)(
      'refuses %s in the contract without printing it',
      (_label, make, shown, before, after) => {
        expect(() => toContractJson(codec, make())).toThrow(refusal(shown, before, after).message);
      },
    );

    it('writes the longest value a numeric holds, 131072 digits before the point and 16383 after', async () => {
      const longest = `${'9'.repeat(131072)}.${'9'.repeat(16383)}`;
      expect(await codec.toWire(new BigDecimal(longest), {})).toBe(longest);
    });

    it('writes the smallest value a numeric holds, a 1 at the 16383rd place after the point', async () => {
      const smallest = `0.${'0'.repeat(16382)}1`;
      expect(await codec.toWire(new BigDecimal(smallest), {})).toBe(smallest);
    });
  });

  describe('contract JSON', () => {
    it('stores a BigDecimal as the decimal text pg/numeric@1 stores', () => {
      const stringCodec = pgNumericDescriptor.factory({})(instanceCtx);
      expect(toContractJson(codec, new BigDecimal('-0012.5'))).toEqual(
        toContractJson(stringCodec, '-12.5'),
      );
    });

    it('reads stored decimal text as a BigDecimal', () => {
      expect(fromContractJson(codec, '12.50').eq(new BigDecimal('12.5'))).toBe(true);
    });

    it('refuses to store a value of the wrong type', () => {
      expect(() => toContractJson(codec, wrongTyped('12.5'))).toThrow(
        "Codec 'pg/numeric-bigdecimal@1' writes a BigDecimal, but received a string.",
      );
    });

    it('refuses a value the column precision excludes, as pg/numeric@1 does', () => {
      const scaled = pgNumericBigDecimalDescriptor.factory({ precision: 3, scale: 1 })(instanceCtx);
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
      pgNumericBigDecimalDescriptor.projectJson(expression, {
        codecId: PG_NUMERIC_BIGDECIMAL_CODEC_ID,
      }),
    ).toEqual(CastExpr.as(expression, 'text'));
  });

  it('packages a column spec with its precision and scale', () => {
    expect(pgNumericBigDecimalColumn({ precision: 10, scale: 2 })).toMatchObject({
      codecId: PG_NUMERIC_BIGDECIMAL_CODEC_ID,
      typeParams: { precision: 10, scale: 2 },
    });
  });
});
