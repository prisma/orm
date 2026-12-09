import { CastExpr, ColumnRef, ParamRef } from '@internal/sql-relational-core/ast';
import { BigDecimal } from '@internal/type-implementations/big-decimal';
import { describe, expect, it } from 'vitest';
import { MYSQL_DECIMAL_BIGDECIMAL_CODEC_ID } from '../src/core/codec-ids';
import { mysqlDecimal } from '../src/core/data-types';
import {
  mysqlDecimalBigDecimalColumn,
  mysqlDecimalBigDecimalDescriptor,
} from '../src/core/decimal-bigdecimal-codec';
import { mysqlDecimalDescriptor } from '../src/core/decimal-codec';

const column = { table: 'Price', name: 'amount' };
const instance = { name: 'test' };
const bigDecimal = (params = {}) => mysqlDecimalBigDecimalDescriptor.factory(params)(instance);
const text = (params = {}) => mysqlDecimalDescriptor.factory(params)(instance);
const wrongTyped = (value: unknown): never => value as never;

class BigDecimalOfAnotherCopy {
  readonly _mantissa = 125n;
  readonly _exponent = -1;
  toString(): string {
    return '12.5';
  }
}
Object.defineProperty(BigDecimalOfAnotherCopy, 'name', { value: 'BigDecimal' });

const SIXTY_FIVE_DIGITS = `-${'9'.repeat(34)}1.${'1'.repeat(29)}9`;

describe('mysql/decimal-bigdecimal@1', () => {
  it('is a codec of the decimal data type, as mysql/decimal@1 is, that does not keep the written form', () => {
    expect({
      codecId: mysqlDecimalBigDecimalDescriptor.codecId,
      dataType: mysqlDecimalBigDecimalDescriptor.dataType,
      traits: mysqlDecimalBigDecimalDescriptor.traits,
      keepsWrittenForm: mysqlDecimalBigDecimalDescriptor.keepsWrittenForm,
    }).toEqual({
      codecId: MYSQL_DECIMAL_BIGDECIMAL_CODEC_ID,
      dataType: mysqlDecimalDescriptor.dataType,
      traits: ['equality', 'order', 'numeric'],
      keepsWrittenForm: undefined,
    });
  });

  it.each([
    [{ precision: 65, scale: 30 }, 'DECIMAL(65,30)'],
    [{ precision: 10, scale: 2 }, 'DECIMAL(65,30)'],
    [undefined, 'DECIMAL(65,30)'],
    [{ precision: 65, scale: 0 }, 'DECIMAL(65,0)'],
  ])(
    'wraps a parameter of a column of %j in the cast to %s that mysql/decimal@1 uses',
    (typeParams, castTo) => {
      const parameter = ParamRef.of('1', {
        codec: { codecId: MYSQL_DECIMAL_BIGDECIMAL_CODEC_ID },
      });
      expect(
        mysqlDecimalBigDecimalDescriptor.wrapParameter(parameter, {
          codecId: MYSQL_DECIMAL_BIGDECIMAL_CODEC_ID,
          ...(typeParams === undefined ? {} : { typeParams }),
        }),
      ).toEqual(CastExpr.as(parameter, castTo));
    },
  );

  it('projects a column into an include as its text, which JSON.parse would round as a number', () => {
    const value = ColumnRef.of('Price', 'amount');
    expect(
      mysqlDecimalBigDecimalDescriptor.projectJson(value, {
        codecId: MYSQL_DECIMAL_BIGDECIMAL_CODEC_ID,
        typeParams: { precision: 65, scale: 30 },
      }),
    ).toEqual(CastExpr.as(value, 'CHAR'));
  });

  it('reads the text the server prints, 65 digits and padded to the scale, as a BigDecimal', async () => {
    const codec = bigDecimal({ precision: 65, scale: 30 });
    const read = await codec.fromWire(SIXTY_FIVE_DIGITS, { column });
    const padded = await codec.fromWire(`1.5${'0'.repeat(29)}`, { column });
    expect({
      instanceOfBigDecimal: read instanceof BigDecimal,
      text: read.toString(),
      paddedEqualsOnePointFive: padded.eq(new BigDecimal('1.5')),
    }).toEqual({
      instanceOfBigDecimal: true,
      text: SIXTY_FIVE_DIGITS,
      paddedEqualsOnePointFive: true,
    });
  });

  it('writes a BigDecimal as decimal text with every digit', async () => {
    const codec = bigDecimal();
    expect([
      await codec.toWire(new BigDecimal(`${'9'.repeat(35)}.${'1'.repeat(30)}`), {}),
      await codec.toWire(new BigDecimal('-0.50'), {}),
    ]).toEqual([`${'9'.repeat(35)}.${'1'.repeat(30)}`, '-0.5']);
  });

  it.each(['NaN', 'Infinity', '-Infinity'])(
    'refuses to write %s, which a MySQL decimal does not hold, asking for a finite BigDecimal, while mysql/decimal@1 keeps its refusal of the text',
    async (value) => {
      await expect(text().toWire(value, {})).rejects.toThrow(
        `Cannot write ${JSON.stringify(value)} to a mysql/decimal@1 value, which holds decimal text, such as "12.50".`,
      );
      await expect(bigDecimal().toWire(new BigDecimal(value), {})).rejects.toMatchObject({
        code: 'RUNTIME.ENCODE_FAILED',
        message: `Cannot write ${value} to a mysql/decimal-bigdecimal@1 value, which holds a finite decimal number: a MySQL decimal holds no NaN and no infinity.`,
        fix: 'Pass a finite BigDecimal.',
      });
    },
  );

  it('refuses digits the parameter cast would round, as mysql/decimal@1 refuses their text', async () => {
    const tiny = `0.${'0'.repeat(29)}1`;
    const holds =
      'to column "Price"."amount": a decimal(40,2) column holds at most 38 digits before the point and 2 after it, and a value sent for it can have at most 38 digits before the point and 27 after it.';
    await expect(text({ precision: 40, scale: 2 }).toWire(tiny, { column })).rejects.toThrow(
      `Cannot write "${tiny}" ${holds}`,
    );
    await expect(
      bigDecimal({ precision: 40, scale: 2 }).toWire(new BigDecimal(tiny), { column }),
    ).rejects.toThrow(`Cannot write ${tiny} ${holds}`);
  });

  it('refuses digits the cast of a parameter declared without a precision would round, naming its own codec', async () => {
    const tiny = `0.${'0'.repeat(30)}1`;
    await expect(bigDecimal().toWire(new BigDecimal(tiny), {})).rejects.toMatchObject({
      code: 'RUNTIME.ENCODE_FAILED',
      message: `Cannot write ${tiny} to a mysql/decimal-bigdecimal@1 value declared without a precision: a value sent for it can have at most 35 digits before the point and 30 after it.`,
      fix: `Round the value to at most 30 digits after the point and keep at most 35 digits before it. In a prepared statement, declare the parameter with the precision and scale of the column it is compared with or written to, as in { codecId: 'mysql/decimal-bigdecimal@1', typeParams: { precision: 65, scale: 0 } }. In raw SQL, pass the value as text without param() and cast it in the SQL to the type of the column it is compared with or written to, as in CAST(\${value} AS DECIMAL(65,0)) for a decimal(65,0) column.`,
      meta: { codecId: MYSQL_DECIMAL_BIGDECIMAL_CODEC_ID, received: tiny },
    });
  });
  it.each([
    ['a string', '12.50'],
    ['a number', 12.5],
    ['a bigint', 12n],
  ])('refuses %s, naming what to pass instead', async (received, value) => {
    await expect(bigDecimal().toWire(wrongTyped(value), {})).rejects.toMatchObject({
      code: 'RUNTIME.ENCODE_FAILED',
      message: `Codec 'mysql/decimal-bigdecimal@1' writes a BigDecimal, but received ${received}.`,
      fix: 'Pass a BigDecimal imported from @prisma/orm-mysql/runtime or @prisma/orm-mariadb/runtime, such as new BigDecimal("12.50"), or author the field as Decimal(as: string) to write decimal text.',
    });
  });

  it('writes the longest values a MySQL decimal holds, 65 digits, and 30 after the point', async () => {
    const whole = '9'.repeat(65);
    const smallest = `0.${'0'.repeat(29)}1`;
    expect([
      await bigDecimal({ precision: 65, scale: 0 }).toWire(new BigDecimal(whole), { column }),
      await bigDecimal({ precision: 65, scale: 30 }).toWire(new BigDecimal(smallest), { column }),
    ]).toEqual([whole, smallest]);
  });

  it('refuses a BigDecimal of another installed copy, naming where to import it from', async () => {
    await expect(
      bigDecimal().toWire(wrongTyped(new BigDecimalOfAnotherCopy()), {}),
    ).rejects.toMatchObject({
      code: 'RUNTIME.ENCODE_FAILED',
      message:
        "Codec 'mysql/decimal-bigdecimal@1' received a BigDecimal from another installed copy of @formatjs/bigdecimal than the one Prisma reads and writes.",
      fix: 'Import BigDecimal from @prisma/orm-mysql/runtime or @prisma/orm-mariadb/runtime and make the value with it.',
    });
  });

  it('converts to and from the stored value under the column parameters, as mysql/decimal@1 stores it', () => {
    const codec = bigDecimal({ precision: 10, scale: 2 });
    const back = codec.fromDataTypeValue(
      mysqlDecimal.valueFrom('2.25', { precision: 10, scale: 2 }),
    );
    expect({
      stored: codec.toDataTypeValue(new BigDecimal('1.5')),
      readIsBigDecimal: back instanceof BigDecimal,
      read: back.toString(),
    }).toEqual({
      stored: text({ precision: 10, scale: 2 }).toDataTypeValue('1.5'),
      readIsBigDecimal: true,
      read: '2.25',
    });
  });

  it('reads a default of a column written without a precision only if the decimal(10,0) the server makes holds it, as mysql/decimal@1 does', () => {
    const read = (codec: { fromDataTypeValue(value: never): unknown }, stored: string) => {
      try {
        return {
          read: String(codec.fromDataTypeValue(mysqlDecimal.valueFrom(stored, {}) as never)),
        };
      } catch (error) {
        return { refused: error instanceof Error ? error.message : String(error) };
      }
    };
    const both = (stored: string) => ({
      bigDecimal: read(bigDecimal(), stored),
      text: read(text(), stored),
    });
    const refusal = (stored: string) => ({ refused: read(text(), stored).refused });
    expect({ fraction: both('1.5'), paddedFraction: both('12.50'), whole: both('12') }).toEqual({
      fraction: { bigDecimal: refusal('1.5'), text: refusal('1.5') },
      paddedFraction: { bigDecimal: refusal('12.50'), text: refusal('12.50') },
      whole: { bigDecimal: { read: '12' }, text: { read: '12' } },
    });
    expect(refusal('1.5').refused).toContain('decimal(10,0)');
  });

  it('refuses to store a value of the wrong type, and NaN, which the column cannot hold', () => {
    expect(() => bigDecimal().toDataTypeValue(wrongTyped('12.5'))).toThrow(
      "Codec 'mysql/decimal-bigdecimal@1' writes a BigDecimal, but received a string.",
    );
    expect(() => bigDecimal().toDataTypeValue(new BigDecimal('NaN'))).toThrow(
      'mysql/decimal JSON value must be decimal text, as in "12.50"',
    );
  });

  it('packages a column spec with its precision and scale', () => {
    expect(mysqlDecimalBigDecimalColumn({ precision: 10, scale: 2 })).toMatchObject({
      codecId: MYSQL_DECIMAL_BIGDECIMAL_CODEC_ID,
      typeParams: { precision: 10, scale: 2 },
    });
  });
});
