import citext from '@internal/extension-citext/runtime';
import type { ResultType } from '@internal/framework-components/runtime';
import postgres from '@internal/postgres/runtime';
import type { QueryOperationTypesBase } from '@internal/sql-contract/types';
import type { CodecTypesBase } from '@internal/sql-relational-core/expression';
import { describe, expectTypeOf, test } from 'vitest';
import type { QueryOperationTypes } from '../src/exports/pack';
import fuzzystrmatch from '../src/exports/runtime';
import { contract } from './fixtures/contract';
import { varcharContract } from './fixtures/varchar-contract';

const db = postgres({ contract, extensions: [fuzzystrmatch] });

describe('fuzzystrmatch operation types', () => {
  test('the SQL query builder types distances as numbers and codes as text', () => {
    const plan = db.sql.public.person
      .select((f, fns) => ({
        levenshtein: fns.fuzzyLevenshtein(f.name, 'Jon'),
        levenshteinLessEqual: fns.fuzzyLevenshteinLessEqual(f.name, f.nickname, 2),
        soundex: fns.fuzzySoundex(f.name),
        difference: fns.fuzzyDifference(f.name, 'Jon'),
        metaphone: fns.fuzzyMetaphone(f.name, 4),
        nullableMetaphone: fns.fuzzyMetaphone(f.nickname, 4),
        dmetaphone: fns.fuzzyDmetaphone(f.nickname),
        dmetaphoneAlt: fns.fuzzyDmetaphoneAlt('Schmidt'),
      }))
      .build();

    expectTypeOf<ResultType<typeof plan>>().toEqualTypeOf<{
      levenshtein: number;
      levenshteinLessEqual: number | null;
      soundex: string;
      difference: number;
      metaphone: string;
      nullableMetaphone: string | null;
      dmetaphone: string | null;
      dmetaphoneAlt: string;
    }>();
  });

  test('the ORM offers each operation as a method of a text field, and through fns', () => {
    db.orm.public.Person.where((p) => p.name.fuzzyLevenshtein('Jon').lte(2))
      .where((p) => p.name.fuzzyLevenshteinLessEqual(p.nickname, 3).lt(3))
      .where((p) => p.name.fuzzyDifference('Jon').eq(4))
      .where((p) => p.name.fuzzyMetaphone(4).eq('JN'))
      .where((p, { fns }) => fns.eq(fns.fuzzySoundex(p.name), fns.fuzzySoundex('Jon')))
      .where((p, { fns }) => fns.eq(fns.fuzzyDmetaphone(p.name), fns.fuzzyDmetaphone('Jon')))
      .orderBy([(p) => p.name.fuzzyDmetaphoneAlt().asc(), (p) => p.name.fuzzySoundex().asc()]);
  });

  test('a field that is not text has no fuzzystrmatch method, and the arguments are typed', () => {
    db.orm.public.Person.where((p) => {
      expectTypeOf(p.id).not.toHaveProperty('fuzzyLevenshtein');
      expectTypeOf(p.name).toHaveProperty('fuzzyLevenshtein');
      return p.name.fuzzyLevenshtein('Jon').lte(2);
    });
    db.sql.public.person.select((f, fns) => ({
      // @ts-expect-error fuzzystrmatch takes text
      levenshtein: fns.fuzzyLevenshtein(f.id, 'Jon'),
      // @ts-expect-error the maximum length is a number
      metaphone: fns.fuzzyMetaphone(f.name, '4'),
      // @ts-expect-error the maximum distance is a number
      lessEqual: fns.fuzzyLevenshteinLessEqual(f.name, 'Jon', '2'),
    }));
    db.orm.public.Person.where((p) =>
      // @ts-expect-error fuzzystrmatch compares text
      p.name.fuzzyDifference(42).eq(4),
    );
  });

  test('varchar, char and citext fields have the fuzzystrmatch methods, typed as on text', () => {
    const tags = postgres({ contract: varcharContract, extensions: [fuzzystrmatch, citext] });
    tags.orm.public.Tag.where((p) => {
      expectTypeOf(p.name).toHaveProperty('fuzzyLevenshtein');
      expectTypeOf(p.code).toHaveProperty('fuzzyLevenshtein');
      expectTypeOf(p.label).toHaveProperty('fuzzyLevenshtein');
      return p.label.fuzzyLevenshtein(p.code).lte(1);
    });
    const plan = tags.sql.public.tag
      .select((f, fns) => ({
        soundex: fns.fuzzySoundex(f.label),
        difference: fns.fuzzyDifference(f.name, f.code),
      }))
      .build();
    expectTypeOf<ResultType<typeof plan>>().toEqualTypeOf<{
      soundex: string;
      difference: number;
    }>();
  });

  test('each entry is a query operation, and the contract accepts the record of them', () => {
    expectTypeOf<QueryOperationTypes<CodecTypesBase>>().toExtend<QueryOperationTypesBase>();
    expectTypeOf<QueryOperationTypes<CodecTypesBase>>().toExtend<Record<string, unknown>>();
  });
});
