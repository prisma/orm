import { describe, expect, it } from 'vitest';
import { isCapabilityKey, isPslIdentifier } from '../src/tokenizer';

describe('isPslIdentifier', () => {
  it.each(['name', '_hidden', 'naïve', 'kebab-case', 'v2', 'Infinityx'])('accepts %s', (text) => {
    expect(isPslIdentifier(text)).toBe(true);
  });

  it.each([
    ['the empty string', ''],
    ['a leading digit', '2nd'],
    ['a leading hyphen', '-name'],
    ['a space', 'two words'],
    ['a digit outside ASCII', 'v٢'],
    ['a number keyword', 'NaN'],
    ['the infinity keyword', 'Infinity'],
  ])('rejects %s', (_, text) => {
    expect(isPslIdentifier(text)).toBe(false);
  });
});

describe('isCapabilityKey', () => {
  it('holds for two identifiers joined by one dot', () => {
    expect(
      ['db.returning', 'conn.interactiveTransactions', 'model.true', 'db.json-agg'].map(
        isCapabilityKey,
      ),
    ).toEqual([true, true, true, true]);
  });

  it('fails for a key the block cannot write', () => {
    expect(
      ['returning', 'db.returning.now', '.returning', 'db.', 'db.NaN', 'db.json agg', 'db.1x'].map(
        isCapabilityKey,
      ),
    ).toEqual([false, false, false, false, false, false, false]);
  });
});
