import { describe, expect, it } from 'vitest';
import { exactNumberForm } from '../src/exact-number-form';

describe('exactNumberForm', () => {
  it.each([
    ['9007199254740993', { $numberLong: '9007199254740993' }],
    ['-9223372036854775807', { $numberLong: '-9223372036854775807' }],
    ['9223372036854775809', { $numberDecimal: '9223372036854775809' }],
    ['0.10000000000000000001', { $numberDecimal: '0.10000000000000000001' }],
    ['1e400', { $numberDecimal: '1E+400' }],
    ['1e9999', undefined],
  ])('gives the form that keeps %s', (text, form) => {
    expect(exactNumberForm(text)).toEqual({ form });
  });

  it.each(['0', '-0', '5', '0.1', '1.50', '1e5', '1e21', '9007199254740992', '18014398509481984'])(
    'gives nothing for %s, which a JavaScript number keeps',
    (text) => {
      expect(exactNumberForm(text)).toBeUndefined();
    },
  );
});
