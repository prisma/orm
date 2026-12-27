import { describe, expect, it } from 'vitest';
import { storedScalarKey } from '../src/stored-scalar-key';

describe('storedScalarKey', () => {
  it('is one text for one numeric value, whichever type holds it', () => {
    const fives = [
      5,
      { $numberLong: '5' },
      { $numberDouble: '5.0' },
      { $numberDecimal: '5' },
      { $numberDecimal: '5.0' },
    ];
    expect(new Set(fives.map(storedScalarKey))).toEqual(new Set(['5']));
  });

  it.each<[string, unknown, unknown]>([
    ['two longs a JavaScript number would round', '9007199254740992', '9007199254740993'],
  ])('tells apart %s', (_, a, b) => {
    expect(storedScalarKey({ $numberLong: a })).not.toBe(storedScalarKey({ $numberLong: b }));
  });

  it('knows zero, the infinities and NaN', () => {
    expect(
      [
        { $numberDouble: '-0.0' },
        { $numberDouble: '-Infinity' },
        { $numberDecimal: '-Infinity' },
        { $numberDecimal: 'NaN' },
      ].map(storedScalarKey),
    ).toEqual(['0', '-Infinity', '-Infinity', 'NaN']);
  });

  it('takes a symbol for its string', () => {
    expect(storedScalarKey({ $symbol: 'x' })).toBe(storedScalarKey('x'));
  });

  it.each([[{ $oid: '64b000000000000000000001' }], [{ $numberLong: 5 }], [{ $gte: 5 }], [[5]]])(
    'leaves %j to be compared by its members',
    (json) => {
      expect(storedScalarKey(json)).toBeUndefined();
    },
  );
});
