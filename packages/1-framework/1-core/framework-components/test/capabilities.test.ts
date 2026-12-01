import { describe, expect, it } from 'vitest';
import { mergeCapabilityKeys } from '../src/shared/capabilities';

describe('mergeCapabilityKeys', () => {
  it('returns a fresh copy of base when contributors is empty', () => {
    const base = ['db.returning'];

    const result = mergeCapabilityKeys(base, []);

    expect(result).toEqual(['db.returning']);
    expect(result).not.toBe(base);
  });

  it('adds each contributor’s keys to base, sorted and without duplicates', () => {
    const result = mergeCapabilityKeys(
      ['db.returning', 'db.lateral'],
      [
        { capabilities: ['conn.interactiveTransactions', 'db.returning'] },
        { capabilities: ['db.distinctOn'] },
      ],
    );

    expect(result).toEqual([
      'conn.interactiveTransactions',
      'db.distinctOn',
      'db.lateral',
      'db.returning',
    ]);
  });

  it('skips contributors that declare no list, and entries that are not strings', () => {
    const result = mergeCapabilityKeys(
      ['db.lateral'],
      [
        {},
        { capabilities: null },
        { capabilities: { db: { returning: true } } },
        { capabilities: ['db.returning', 42, null] },
      ],
    );

    expect(result).toEqual(['db.lateral', 'db.returning']);
  });

  it('does not mutate base or contributors (frozen inputs)', () => {
    const base = Object.freeze(['db.lateral']);
    const contributor = Object.freeze({ capabilities: Object.freeze(['db.returning']) });

    expect(mergeCapabilityKeys(base, [contributor])).toEqual(['db.lateral', 'db.returning']);
    expect(base).toEqual(['db.lateral']);
  });
});
