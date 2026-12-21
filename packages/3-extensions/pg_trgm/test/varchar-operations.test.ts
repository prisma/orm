import postgres from '@internal/postgres/runtime';
import { describe, expect, it } from 'vitest';
import pgTrgm from '../src/exports/runtime';
import { varcharContract } from './fixtures/varchar-contract';

const db = postgres({ contract: varcharContract, extensions: [pgTrgm] });

describe('pg_trgm on varchar and char fields', () => {
  it('renders an operation on a varchar field, as a method and through fns', () => {
    const tags = db.orm.public.Tag;
    const method = tags.select('id').where((p) => p.name.trgmSimilar('word'));
    const fn = tags.select('id').where((p, { fns }) => fns.trgmSimilar(p.name, 'word'));
    const expected = {
      sql: 'SELECT "tag"."id" AS "id" FROM "public"."tag" WHERE "tag"."name" % $1',
      params: ['word'],
    };
    expect(db.toSql(method.prepared.all().plan)).toEqual(expected);
    expect(db.toSql(fn.prepared.all().plan)).toEqual(expected);
  });

  it('renders an operation on a char field in the SQL query builder', () => {
    const plan = db.sql.public.tag
      .select('id')
      .select('score', (f, fns) => fns.trgmSimilarity(f.code, f.name))
      .build();
    expect(db.toSql(plan)).toEqual({
      sql: 'SELECT "id" AS "id", similarity("tag"."code", "tag"."name") AS "score" FROM "public"."tag"',
      params: [],
    });
  });
});
