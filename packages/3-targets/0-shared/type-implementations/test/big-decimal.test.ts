import { describe, expect, it } from 'vitest';
import {
  BigDecimal,
  bigDecimalFromText,
  bigDecimalToText,
  type DecimalTextBound,
  decimalTextSignificand,
  isBigDecimal,
  shownBigDecimal,
  shownDecimalText,
} from '../src/exports/big-decimal';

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

const WIDE: DecimalTextBound = { kind: 'digits', integerDigits: 1000, fractionDigits: 1000 };

describe('bigDecimalToText', () => {
  it('writes every digit of a value with more than 20 significant digits', () => {
    const text = '123456789012345678901234567890.123456789012345678901234567891';
    expect(bigDecimalToText(new BigDecimal(text), WIDE)).toEqual({ kind: 'text', text });
  });

  it('writes a very small value as decimal text without an exponent', () => {
    expect(bigDecimalToText(new BigDecimal('1e-30'), WIDE)).toEqual({
      kind: 'text',
      text: '0.000000000000000000000000000001',
    });
  });

  it.each(['NaN', 'Infinity', '-Infinity'])('writes %s as its name', (text) => {
    expect(bigDecimalToText(new BigDecimal(text), WIDE)).toEqual({ kind: 'text', text });
  });

  it('writes negative zero as 0', () => {
    expect(bigDecimalToText(new BigDecimal('-0.00'), WIDE)).toEqual({ kind: 'text', text: '0' });
  });

  it('refuses a BigDecimal of another installed copy', () => {
    expect(bigDecimalToText(new BigDecimalOfAnotherCopy(), WIDE)).toEqual({ kind: 'another-copy' });
  });

  it.each([
    ['a string', '12.50'],
    ['a number', 12.5],
    ['a bigint', 12n],
    ['null', null],
    ['a Date', new Date(0)],
    ['a object', { value: '12.5' }],
  ])('refuses %s as a value of the wrong type', (received, value) => {
    expect(bigDecimalToText(value, WIDE)).toEqual({ kind: 'wrong-type', received });
  });
});

describe('decimalTextSignificand', () => {
  it.each([
    ['12.50', { negative: false, digits: '125', exponent: -1 }],
    ['-0.00120', { negative: true, digits: '12', exponent: -4 }],
    ['1200', { negative: false, digits: '12', exponent: 2 }],
    ['0', { negative: false, digits: '0', exponent: 0 }],
    [`1${'0'.repeat(6145)}`, { negative: false, digits: '1', exponent: 6145 }],
    [`0.${'0'.repeat(6176)}15`, { negative: false, digits: '15', exponent: -6178 }],
  ])('reads %s as its significant digits and the exponent of the last one', (text, significand) => {
    expect(decimalTextSignificand(text)).toEqual(significand);
  });
});

describe('shownDecimalText', () => {
  it.each([
    ['12.50', '12.50'],
    ['NaN', 'NaN'],
    ['-Infinity', '-Infinity'],
    ['1234567890123456789012345678901234567890', '1234567890123456789012345678901234567890'],
  ])('shows text of at most 40 characters as it is: %s', (text, shown) => {
    expect(shownDecimalText(text)).toBe(shown);
  });

  it.each([
    [`1${'0'.repeat(6145)}`, '1E+6145'],
    [`-0.${'0'.repeat(6176)}1`, '-1E-6177'],
    [
      `9999999999999999999999999999999999${'0'.repeat(6112)}`,
      '9.999999999999999999999999999999999E+6145',
    ],
    [
      '12345678901234567890123456789012345678901234567890',
      '1.2345678901234567890123456789012345…E+49',
    ],
    [
      '-12345678901234567890.12345678901234567890123456',
      '-1.2345678901234567890123456789012345…E+19',
    ],
  ])('shows longer text in exponent form with at most 35 significant digits', (text, shown) => {
    expect(shownDecimalText(text)).toBe(shown);
  });
});

describe('the fields of the pinned @formatjs/bigdecimal a BigDecimal is read through', () => {
  it.each([
    ['12.50', 125n, -1],
    ['-0.0012', -12n, -4],
    ['1200', 12n, 2],
    ['0', 0n, 0],
    ['1e100000000', 1n, 100000000],
  ])(
    'hold %s as its mantissa without trailing zeros and the exponent of its last digit',
    (text, mantissa, exponent) => {
      const value = new BigDecimal(text);
      expect({ mantissa: value._mantissa, exponent: value._exponent }).toEqual({
        mantissa,
        exponent,
      });
    },
  );
});

describe('bigDecimalToText with a bound on the digits', () => {
  const bound: DecimalTextBound = { kind: 'digits', integerDigits: 5, fractionDigits: 3 };

  it.each([
    ['99999', '99999'],
    ['-0.001', '-0.001'],
    ['12345.678', '12345.678'],
  ])('writes %s, which the bound holds', (text, written) => {
    expect(bigDecimalToText(new BigDecimal(text), bound)).toEqual({ kind: 'text', text: written });
  });

  it.each([
    ['100000', 6, 0, 1, 5, 6, '100000'],
    ['0.0001', 0, 4, 1, -4, 6, '0.0001'],
    ['123456.5', 6, 1, 7, -1, 8, '123456.5'],
    ['1e100000000', 100000001, 0, 1, 100000000, 100000001, '1E+100000000'],
    ['-1e-100000000', 0, 100000000, 1, -100000000, 100000003, '-1E-100000000'],
  ])(
    'refuses %s without printing it, with its digits and a bounded form',
    (text, integerDigits, fractionDigits, significantDigits, exponent, textLength, shown) => {
      expect(bigDecimalToText(new BigDecimal(text), bound)).toEqual({
        kind: 'beyond-bound',
        integerDigits,
        fractionDigits,
        significantDigits,
        exponent,
        textLength,
        shown,
      });
    },
  );

  it('refuses a power of ten with a billion zeros at once', () => {
    const started = Date.now();
    const result = bigDecimalToText(new BigDecimal(10).pow(1000000000), bound);
    expect({ result, quick: Date.now() - started < 1000 }).toEqual({
      result: {
        kind: 'beyond-bound',
        integerDigits: 1000000001,
        fractionDigits: 0,
        significantDigits: 1,
        exponent: 1000000000,
        textLength: 1000000001,
        shown: '1E+1000000000',
      },
      quick: true,
    });
  });

  it('refuses a value of three million significant digits in time near what building it takes', () => {
    const builtAt = Date.now();
    const value = new BigDecimal(3).pow(6300000);
    const built = Date.now() - builtAt;
    const refusedAt = Date.now();
    const result = bigDecimalToText(value, bound);
    const refused = Date.now() - refusedAt;
    expect({ result, inTime: refused <= 5 * built + 300 }).toEqual({
      result: {
        kind: 'beyond-bound',
        integerDigits: 3005864,
        fractionDigits: 0,
        significantDigits: 3005864,
        exponent: 0,
        textLength: 3005864,
        shown: '8.0303388888512553210374655049277958…E+3005863',
      },
      inTime: true,
    });
  });

  it.each([
    ['9', 1],
    ['11', 2],
    ['999999999999999999', 18],
    ['1000000000000000009', 19],
    ['1000000000000000001', 19],
    [`${'9'.repeat(50)}`, 50],
    [`1${'0'.repeat(49)}1`, 51],
  ])('counts the significant digits of %s exactly', (text, significantDigits) => {
    expect(
      bigDecimalToText(new BigDecimal(text), {
        kind: 'digits',
        integerDigits: 0,
        fractionDigits: 0,
      }),
    ).toMatchObject({
      significantDigits,
    });
  });

  it.each(['NaN', 'Infinity', '-Infinity'])('writes %s whatever the bound', (text) => {
    expect(
      bigDecimalToText(new BigDecimal(text), {
        kind: 'digits',
        integerDigits: 0,
        fractionDigits: 0,
      }),
    ).toEqual({ kind: 'text', text });
  });
});

describe('bigDecimalToText with a bound on the length of the text', () => {
  const bound: DecimalTextBound = { kind: 'text-length', longestText: 10 };

  it.each(['1234567890', '-123456789', '12345678.9', '-0.0000001', 'NaN', '-Infinity'])(
    'writes %s, whose text is at most 10 characters',
    (text) => {
      expect(bigDecimalToText(new BigDecimal(text), bound)).toEqual({ kind: 'text', text });
    },
  );

  it.each([
    ['12345678901', 11, 0, 11, 0, 11, '12345678901'],
    ['-12345678.9', 8, 1, 9, -1, 11, '-12345678.9'],
    ['0.123456789', 0, 9, 9, -9, 11, '0.123456789'],
    ['-0.00000001', 0, 8, 1, -8, 11, '-0.00000001'],
    ['1e100000000', 100000001, 0, 1, 100000000, 100000001, '1E+100000000'],
    ['-1e-100000000', 0, 100000000, 1, -100000000, 100000003, '-1E-100000000'],
  ])(
    'refuses %s without printing it, with the length of its text',
    (text, integerDigits, fractionDigits, significantDigits, exponent, textLength, shown) => {
      expect(bigDecimalToText(new BigDecimal(text), bound)).toEqual({
        kind: 'beyond-bound',
        integerDigits,
        fractionDigits,
        significantDigits,
        exponent,
        textLength,
        shown,
      });
    },
  );

  it.each([
    '0',
    '-0.5',
    '1.5e-30',
    '-123.456',
    '-1e5',
    '0.001',
    `1${'0'.repeat(49)}1`,
    '-12345678901234567890.123',
  ])('counts the text of %s as its printed length', (text) => {
    const value = new BigDecimal(text);
    expect(bigDecimalToText(value, { kind: 'text-length', longestText: 0 })).toMatchObject({
      kind: 'beyond-bound',
      textLength: value.toString().length,
    });
  });
});

describe('shownBigDecimal', () => {
  it.each([
    '12.50',
    '-0.0012',
    '1234567890123456789012345678901234567890',
    '12345678901234567890123456789012345678901234567890',
    '-12345678901234567890.12345678901234567890123456',
    `0.${'0'.repeat(60)}1`,
    'NaN',
    '-Infinity',
  ])('shows %s as shownDecimalText shows its text', (text) => {
    const value = new BigDecimal(text);
    expect(shownBigDecimal(value)).toBe(shownDecimalText(value.toString()));
  });

  it('shows 1e100000000 in exponent form at once', () => {
    expect(shownBigDecimal(new BigDecimal('1e100000000'))).toBe('1E+100000000');
  });
});

describe('the BigDecimal this module exports', () => {
  it('is the class isBigDecimal checks', () => {
    expect(isBigDecimal(new BigDecimal('1.5'))).toBe(true);
  });
});
