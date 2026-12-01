import { BigDecimal } from '@formatjs/bigdecimal';
import { describe, expect, it } from 'vitest';
import { bigDecimalFromText, bigDecimalToText, isBigDecimal } from '../src/big-decimal';

class BigDecimalOfAnotherCopy {
  readonly _mantissa = 1250n;
  readonly _exponent = -2;
  toString(): string {
    return '12.5';
  }
}
Object.defineProperty(BigDecimalOfAnotherCopy, 'name', { value: 'BigDecimal' });

describe('isBigDecimal', () => {
  it('holds for a BigDecimal', () => {
    expect(isBigDecimal(new BigDecimal('12.5'))).toBe(true);
  });

  it.each([
    ['decimal text', '12.5'],
    ['a number', 12.5],
    ['a bigint', 12n],
    ['null', null],
    ['a BigDecimal of another installed copy', new BigDecimalOfAnotherCopy()],
  ])('does not hold for %s', (_label, value) => {
    expect(isBigDecimal(value)).toBe(false);
  });
});

describe('bigDecimalFromText', () => {
  it('keeps every digit of a value with more than 20 significant digits', () => {
    const text = '-123456789012345678901234567890.123456789012345678901234567891';
    expect(bigDecimalFromText(text)?.toString()).toBe(text);
  });

  it('reads decimal text with leading and trailing zeros as the same value', () => {
    expect(bigDecimalFromText('0012.500')?.eq(new BigDecimal('12.5'))).toBe(true);
  });

  it.each([
    ['1E+3', '1000'],
    ['1.23E-5', '0.0000123'],
    ['-5E-1', '-0.5'],
  ])('reads %j, decimal text with an exponent, as %j', (text, printed) => {
    expect(bigDecimalFromText(text)?.toString()).toBe(printed);
  });

  it('reads NaN as a BigDecimal that is NaN', () => {
    expect(bigDecimalFromText('NaN')?.isNaN()).toBe(true);
  });

  it.each([
    ['Infinity', false],
    ['-Infinity', true],
  ])('reads %j as an infinity', (text, negative) => {
    const value = bigDecimalFromText(text);
    expect({ finite: value?.isFinite(), negative: value?.isNegative() }).toEqual({
      finite: false,
      negative,
    });
  });

  it.each(['', ' 1', '1.', '.5', '+1', 'abc', '1_000', 'nan', 'inf'])(
    'reads %j as no value',
    (text) => {
      expect(bigDecimalFromText(text)).toBeUndefined();
    },
  );
});

describe('bigDecimalToText', () => {
  it('writes every digit of a value with more than 20 significant digits', () => {
    const text = '123456789012345678901234567890.123456789012345678901234567891';
    expect(bigDecimalToText(new BigDecimal(text))).toEqual({ kind: 'text', text });
  });

  it('writes a very small value as decimal text without an exponent', () => {
    expect(bigDecimalToText(new BigDecimal('1e-30'))).toEqual({
      kind: 'text',
      text: '0.000000000000000000000000000001',
    });
  });

  it.each(['NaN', 'Infinity', '-Infinity'])('writes %s as its name', (text) => {
    expect(bigDecimalToText(new BigDecimal(text))).toEqual({ kind: 'text', text });
  });

  it('writes negative zero as 0', () => {
    expect(bigDecimalToText(new BigDecimal('-0.00'))).toEqual({ kind: 'text', text: '0' });
  });

  it('refuses a BigDecimal of another installed copy', () => {
    expect(bigDecimalToText(new BigDecimalOfAnotherCopy())).toEqual({ kind: 'another-copy' });
  });

  it.each([
    ['a string', '12.50'],
    ['a number', 12.5],
    ['a bigint', 12n],
    ['null', null],
    ['a Date', new Date(0)],
    ['a object', { value: '12.5' }],
  ])('refuses %s as a value of the wrong type', (received, value) => {
    expect(bigDecimalToText(value)).toEqual({ kind: 'wrong-type', received });
  });
});
