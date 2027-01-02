import type { MongoCollationOptionsInput } from '@internal/mongo-contract';
import { describe, expect, it } from 'vitest';
import { contract, plan, planned, refusal, schemaCollection } from './mongo-statement-fixtures';

const words = (seed: string, collation: MongoCollationOptionsInput, collection = 'words') =>
  contract(
    seed,
    { Word: { collection, fields: ['_id', 'text'] } },
    { [collection]: { required: ['text'], collation } },
  );

/** Collection `name` as MongoDB reports it, with every field of its collation. */
const live = (collation: MongoCollationOptionsInput, name = 'words') =>
  schemaCollection(name, {
    required: ['text'],
    collation: {
      caseLevel: false,
      caseFirst: 'off',
      strength: 3,
      numericOrdering: false,
      alternate: 'non-ignorable',
      maxVariable: 'punct',
      normalization: false,
      backwards: false,
      ...collation,
    },
  });

const refused = (collection: string, change: string) => [
  {
    kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
    summary: `Cannot change collection option 'collation' on ${collection}`,
    why: `Prisma cannot plan a change to the 'collation' option of a collection that exists: ${change}. Give the option its old value in the contract again.`,
  },
];

describe('MongoMigrationPlanner, a collation setting whose default depends on the locale, against a database', () => {
  it.each<[string, MongoCollationOptionsInput, string]>([
    ['caseFirst', { locale: 'en', caseFirst: 'upper' }, 'caseFirst from "upper" to unset'],
    ['alternate', { locale: 'en', alternate: 'shifted' }, 'alternate from "shifted" to unset'],
    ['backwards', { locale: 'en', backwards: true }, 'backwards from true to unset'],
    ['normalization', { locale: 'en', normalization: true }, 'normalization from true to unset'],
    [
      'backwards, stated with the default of its locale',
      { locale: 'fr_CA', backwards: true },
      'backwards from true to unset',
    ],
  ])('refuses the removal of %s, which the signed contract states', (_name, before, change) => {
    const result = plan({
      from: words('from', before),
      to: words('to', { locale: before.locale }),
      schema: [live(before)],
      fromDatabase: true,
    });
    expect(refusal(result)).toEqual(refused('words', change));
  });

  it('plans nothing for a setting that no contract stated, since MongoDB filled it in', () => {
    const unchanged = words('same', { locale: 'fr_CA' });
    const result = plan({
      from: unchanged,
      to: unchanged,
      schema: [live({ locale: 'fr_CA', backwards: true })],
      fromDatabase: true,
    });
    expect(planned(result).labels).toEqual([]);
  });

  it('plans nothing for a removed setting when the signed contract cannot be read', () => {
    const result = plan({
      from: null,
      to: words('to', { locale: 'en' }),
      schema: [live({ locale: 'en', alternate: 'shifted' })],
      fromDatabase: true,
    });
    expect(planned(result).labels).toEqual([]);
  });

  it.each<[string, MongoCollationOptionsInput, MongoCollationOptionsInput]>([
    ['without the setting', { locale: 'en', alternate: 'shifted' }, { locale: 'en' }],
    [
      'with another locale, whose default is the stated value',
      { locale: 'en', normalization: true },
      { locale: 'vi', normalization: true },
    ],
  ])(
    'plans nothing when the user recreated the collection %s, as the new contract says',
    (_name, before, recreated) => {
      const result = plan({
        from: words('from', before),
        to: words('to', { locale: recreated.locale }),
        schema: [live(recreated)],
        fromDatabase: true,
      });
      expect(planned(result).labels).toEqual([]);
    },
  );

  it('plans nothing when both contracts state the setting', () => {
    const shifted: MongoCollationOptionsInput = { locale: 'en', alternate: 'shifted' };
    const result = plan({
      from: words('from', shifted),
      to: words('to', shifted),
      schema: [live(shifted)],
      fromDatabase: true,
    });
    expect(planned(result).labels).toEqual([]);
  });

  it.each([
    ['the same plan renames', 'words'],
    ['was renamed by hand', 'terms'],
  ])('refuses the removal on a collection that %s', (_name, liveName) => {
    const shifted: MongoCollationOptionsInput = { locale: 'en', alternate: 'shifted' };
    const result = plan({
      from: words('from', shifted),
      to: words('to', { locale: 'en' }, 'terms'),
      schema: [live(shifted, liveName)],
      fromDatabase: true,
    });
    expect(refusal(result)).toEqual(refused('terms', 'alternate from "shifted" to unset'));
  });

  it('renames a collection whose collation has a setting no contract stated', () => {
    const result = plan({
      from: words('from', { locale: 'fr_CA' }),
      to: words('to', { locale: 'fr_CA' }, 'terms'),
      schema: [live({ locale: 'fr_CA', backwards: true })],
      fromDatabase: true,
    });
    expect(planned(result).labels).toEqual(['Rename collection words to terms']);
  });
});
