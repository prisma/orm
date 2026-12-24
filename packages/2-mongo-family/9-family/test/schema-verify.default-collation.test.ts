import {
  MongoSchemaCollection,
  MongoSchemaCollectionOptions,
  MongoSchemaIndex,
  MongoSchemaIR,
} from '@internal/mongo-schema-ir';
import type { CollationOptions } from '@internal/mongo-value/mongodb-types';
import { ifDefined } from '@internal/utils/defined';
import { describe, expect, it } from 'vitest';
import { diffMongoSchemas } from '../src/core/schema-diff';
import { canonicalizeSchemasForVerification } from '../src/core/schema-verify/canonicalize-introspection';

const simple = { locale: 'simple' };
const enWritten = { locale: 'en', strength: 2 } as const;
const enReported = { ...enWritten, caseLevel: false, numericOrdering: false } as const;
const frReported = { locale: 'fr', strength: 3, caseLevel: false, numericOrdering: false } as const;

type Indexes = Readonly<Record<string, CollationOptions | undefined>>;

function people(
  collection: CollationOptions | undefined,
  indexes: Indexes,
  fromDatabase: boolean,
): MongoSchemaIR {
  return new MongoSchemaIR(
    [
      new MongoSchemaCollection({
        name: 'people',
        indexes: Object.entries(indexes).map(
          ([name, collation]) =>
            new MongoSchemaIndex({
              name,
              keys: [{ field: 'email', direction: 1 }],
              ...ifDefined('collation', collation),
            }),
        ),
        ...(collection && {
          options: new MongoSchemaCollectionOptions({ collation: collection }),
        }),
      }),
    ],
    { fromDatabase },
  );
}

function canonical(
  expected: readonly [CollationOptions | undefined, Indexes],
  live: readonly [CollationOptions | undefined, Indexes],
) {
  return canonicalizeSchemasForVerification(people(...live, true), people(...expected, false));
}

function reportedIndexes(...schemas: Parameters<typeof canonical>): readonly string[] {
  const { live, expected } = canonical(...schemas);
  return diffMongoSchemas(live, expected, true, () => 'managed').failures.map(
    ({ path }) => path[1] ?? '',
  );
}

describe('an index of a collection with a default collation', () => {
  it.each([
    ['none given', undefined, enReported],
    ['the default as the collection writes it', enWritten, enReported],
    ['the default with a field MongoDB fills in', { ...enWritten, caseLevel: false }, enReported],
    ['simple', simple, undefined],
    ['another collation', { locale: 'fr' }, frReported],
  ])('verifies with %s', (_, written, reported) => {
    expect(
      reportedIndexes([enWritten, { email_1: written }], [enReported, { email_1: reported }]),
    ).toEqual([]);
  });

  it.each([
    ['none given, live simple', undefined, undefined],
    ['none given, live another', undefined, frReported],
    ['simple, live the default', simple, enReported],
    ['another, live the default', { locale: 'fr' }, enReported],
    ['the default written, live simple', enWritten, undefined],
  ])('is reported with %s', (_, written, reported) => {
    expect(
      reportedIndexes([enWritten, { email_1: written }], [enReported, { email_1: reported }]),
    ).toContain('index:email_1');
  });

  it('tells an inheriting index from a simple one on the same keys', () => {
    expect(
      reportedIndexes(
        [enWritten, { inherited: undefined, bytes: simple }],
        [enReported, { bytes: undefined, inherited: enReported }],
      ),
    ).toEqual([]);
  });

  it('describes a live index without a counterpart as a contract would write it', () => {
    const { live } = canonical(
      [enWritten, {}],
      [enReported, { bytes: undefined, french: frReported, inherited: enReported }],
    );

    expect(
      live.collection('people')?.indexes.map(({ name, collation }) => [name, collation]),
    ).toEqual([
      ['bytes', simple],
      ['french', frReported],
      ['inherited', undefined],
    ]);
  });
});

describe('an index of a collection whose default collation the contract does not have', () => {
  it.each([
    ['accepts an index with the live default', undefined, enReported, []],
    [
      'reports a simple index as missing and as extra',
      undefined,
      undefined,
      ['index:email_1', 'index:email_1'],
    ],
    ['accepts a simple index the contract calls simple', simple, undefined, []],
  ])('%s', (_, written, reported, indexIssues) => {
    expect(
      reportedIndexes([undefined, { email_1: written }], [enReported, { email_1: reported }]),
    ).toEqual([...indexIssues, 'options']);
  });
});

describe('an index of a collection without a default collation', () => {
  it('verifies a simple index, which MongoDB reports without a collation', () => {
    expect(
      reportedIndexes([undefined, { email_1: simple }], [undefined, { email_1: undefined }]),
    ).toEqual([]);
  });

  it('reports a second live index that differs only in a collation field the contract leaves out', () => {
    expect(
      reportedIndexes(
        [undefined, { email_en: { locale: 'en' } }],
        [undefined, { email_en: { ...enReported, strength: 3 }, email_weak: enReported }],
      ),
    ).toEqual(['index:email_weak']);
  });
});
