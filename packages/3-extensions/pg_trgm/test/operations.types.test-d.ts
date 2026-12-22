import citext from '@internal/extension-citext/runtime';
import type { ResultType } from '@internal/framework-components/runtime';
import postgres from '@internal/postgres/runtime';
import type { QueryOperationTypesBase } from '@internal/sql-contract/types';
import type { CodecTypesBase } from '@internal/sql-relational-core/expression';
import { describe, expectTypeOf, test } from 'vitest';
import type { QueryOperationTypes } from '../src/exports/pack';
import pgTrgm from '../src/exports/runtime';
import { contract } from './fixtures/contract';
import { varcharContract } from './fixtures/varchar-contract';

const db = postgres({ contract, extensions: [pgTrgm] });

describe('pg_trgm operation types', () => {
  test('the SQL query builder types each measure as a number and each predicate as a condition', () => {
    const plan = db.sql.public.post
      .select((f, fns) => ({
        similarity: fns.trgmSimilarity(f.title, 'word'),
        wordSimilarity: fns.trgmWordSimilarity(f.title, 'word'),
        strictWordSimilarity: fns.trgmStrictWordSimilarity(f.title, 'word'),
        distance: fns.trgmDistance(f.title, 'word'),
        wordDistance: fns.trgmWordDistance(f.title, 'word'),
        strictWordDistance: fns.trgmStrictWordDistance(f.title, 'word'),
        similar: fns.trgmSimilar(f.title, 'word'),
        wordSimilar: fns.trgmWordSimilar(f.title, 'word'),
        strictWordSimilar: fns.trgmStrictWordSimilar(f.title, f.body),
      }))
      .build();

    expectTypeOf<ResultType<typeof plan>>().toEqualTypeOf<{
      similarity: number;
      wordSimilarity: number;
      strictWordSimilarity: number;
      distance: number;
      wordDistance: number;
      strictWordDistance: number;
      similar: boolean;
      wordSimilar: boolean;
      strictWordSimilar: boolean | null;
    }>();
  });

  test('the ORM offers each operation as a method of a text field, and through fns', () => {
    db.orm.public.Post.where((p) => p.title.trgmSimilar('word'))
      .where((p) => p.body.trgmWordSimilar('word'))
      .where((p) => p.title.trgmStrictWordSimilar(p.body))
      .where((p) => p.title.trgmSimilarity('word').gt(0.3))
      .where((p, { fns }) => fns.gte(fns.trgmWordSimilarity(p.title, 'word'), 0.5))
      .orderBy([
        (p) => p.title.trgmDistance('word').asc(),
        (p) => p.title.trgmWordDistance('word').asc(),
        (p, { fns }) => fns.trgmStrictWordDistance(p.title, 'word').asc(),
        (p) => p.title.trgmStrictWordSimilarity('word').desc(),
      ]);
  });

  test('a field that is not text has no pg_trgm method, and fns refuses it', () => {
    db.orm.public.Post.where((p) => {
      expectTypeOf(p.id).not.toHaveProperty('trgmSimilar');
      expectTypeOf(p.title).toHaveProperty('trgmSimilar');
      return p.title.trgmSimilar('word');
    });
    db.sql.public.post.select('id').where((f, fns) =>
      // @ts-expect-error pg_trgm compares text
      fns.trgmSimilar(f.id, 'word'),
    );
    db.orm.public.Post.where((p) =>
      // @ts-expect-error pg_trgm compares text
      p.title.trgmSimilar(42),
    );
  });

  test('varchar, char and citext fields have the pg_trgm methods, typed as on text', () => {
    const tags = postgres({ contract: varcharContract, extensions: [pgTrgm, citext] });
    tags.orm.public.Tag.where((p) => {
      expectTypeOf(p.name).toHaveProperty('trgmSimilar');
      expectTypeOf(p.code).toHaveProperty('trgmSimilar');
      expectTypeOf(p.label).toHaveProperty('trgmSimilar');
      return p.name.trgmSimilar(p.code);
    });
    const plan = tags.sql.public.tag
      .select((f, fns) => ({ score: fns.trgmSimilarity(f.name, f.code) }))
      .build();
    expectTypeOf<ResultType<typeof plan>>().toEqualTypeOf<{ score: number }>();
  });

  test('each entry is a query operation, and the contract accepts the record of them', () => {
    expectTypeOf<QueryOperationTypes<CodecTypesBase>>().toExtend<QueryOperationTypesBase>();
    expectTypeOf<QueryOperationTypes<CodecTypesBase>>().toExtend<Record<string, unknown>>();
  });
});
