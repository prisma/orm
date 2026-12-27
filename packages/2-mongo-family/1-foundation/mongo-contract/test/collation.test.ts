import { describe, expect, it } from 'vitest';
import { writtenCollationsMatch } from '../src/collation';

const en = { locale: 'en' };

describe('writtenCollationsMatch', () => {
  it.each([
    ['none on either side', undefined, undefined],
    ['simple and none', { locale: 'simple' }, undefined],
    [
      'defaults that hold for every locale, written and left out',
      { ...en, strength: 3, caseLevel: false, numericOrdering: false, maxVariable: 'punct' },
      en,
    ],
    [
      'defaults of most locales, written and left out',
      {
        ...en,
        caseFirst: 'off',
        alternate: 'non-ignorable',
        normalization: false,
        backwards: false,
      },
      en,
    ],
    ['one collation in another key order', { strength: 2, locale: 'en' }, { ...en, strength: 2 }],
  ])('matches %s', (_, first, second) => {
    expect(writtenCollationsMatch(first, second)).toBe(true);
    expect(writtenCollationsMatch(second, first)).toBe(true);
  });

  it.each([
    ['a collation and none', en, undefined],
    ['a collation and simple', en, { locale: 'simple' }],
    ['two locales', en, { locale: 'fr' }],
    ['two strengths', { ...en, strength: 2 }, en],
    ['an option with a value most locales do not use', { ...en, caseFirst: 'upper' }, en],
    [
      'two values of an option, one of them the default of most locales',
      { locale: 'fr_CA', backwards: true },
      { locale: 'fr_CA', backwards: false },
    ],
  ])('does not match %s', (_, first, second) => {
    expect(writtenCollationsMatch(first, second)).toBe(false);
    expect(writtenCollationsMatch(second, first)).toBe(false);
  });
});
