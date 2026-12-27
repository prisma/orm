import { describe, expect, it } from 'vitest';
import { roundedNumberOf } from '../src/rounded-number';

describe('roundedNumberOf', () => {
  it.each([
    ['9007199254740993', '9007199254740992', { $numberLong: '9007199254740993' }],
    ['72057594037927940', '72057594037927936', { $numberLong: '72057594037927940' }],
    ['7.205759403792794e16', '72057594037927936', { $numberLong: '72057594037927940' }],
    ['1234567890123456800', '1234567890123456768', { $numberLong: '1234567890123456800' }],
    ['-9223372036854775807', '-9223372036854775808', { $numberLong: '-9223372036854775807' }],
    ['9223372036854775809', '9223372036854775808', { $numberDecimal: '9223372036854775809' }],
    ['0.10000000000000000001', '0.1', { $numberDecimal: '0.10000000000000000001' }],
    ['1e400', 'Infinity', { $numberDecimal: '1E+400' }],
    ['1e9999', 'Infinity', undefined],
    ['1'.repeat(400), 'Infinity', undefined],
    ['123456789012345678901', '123456789012345680000', { $numberDecimal: '123456789012345678901' }],
  ])('says that %s becomes %s, and gives the form that keeps it', (text, rounded, form) => {
    expect(roundedNumberOf(text)).toEqual({ rounded, form });
  });

  it.each([
    ...['0', '-0', '5', '1.0', '0.1', '1.50', '1e3', '1e5', '1e21', '1e23'],
    ...['9007199254740992', '18014398509481984', '72057594037927936', '-9223372036854775808'],
    String(2n ** 70n),
  ])('gives nothing for %s, which a JavaScript number keeps', (text) => {
    expect(roundedNumberOf(text)).toBeUndefined();
  });
});
