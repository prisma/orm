import { describe, expect, it } from 'vitest';
import { BigDecimal, bigDecimalToText } from '../src/exports/big-decimal';

class BigDecimalOfAnotherCopy {
  readonly _mantissa = 1250n;
  readonly _exponent = -2;
  toString(): string {
    return '12.5';
  }
}
Object.defineProperty(BigDecimalOfAnotherCopy, 'name', { value: 'BigDecimal' });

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

  it('refuses a value with the fields the pinned library gives a BigDecimal, made by another class of that name', () => {
    class OtherCopy {}
    Object.defineProperty(OtherCopy, 'name', { value: 'BigDecimal' });
    const madeElsewhere = Object.assign(new OtherCopy(), new BigDecimal('12.5'));
    expect(bigDecimalToText(madeElsewhere)).toEqual({ kind: 'another-copy' });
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
