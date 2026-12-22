import postgres from '@internal/postgres/runtime';
import { ParamRef } from '@internal/sql-relational-core/ast';
import { describe, expect, it } from 'vitest';
import pgTrgm from '../src/exports/runtime';
import { contract } from './fixtures/contract';

const db = postgres({ contract, extensions: [pgTrgm] });
const posts = db.orm.public.Post;

const operations = [
  ['trgmSimilarity', 'similarity("post"."title", $1)'],
  ['trgmWordSimilarity', 'word_similarity($1, "post"."title")'],
  ['trgmStrictWordSimilarity', 'strict_word_similarity($1, "post"."title")'],
  ['trgmDistance', '(("post"."title") <-> ($1))'],
  ['trgmWordDistance', '(("post"."title") <->> ($1))'],
  ['trgmStrictWordDistance', '(("post"."title") <->>> ($1))'],
] as const;

const predicates = [
  ['trgmSimilar', '(("post"."title") % ($1))'],
  ['trgmWordSimilar', '(("post"."title") %> ($1))'],
  ['trgmStrictWordSimilar', '(("post"."title") %>> ($1))'],
] as const;

describe('the SQL each pg_trgm operation renders', () => {
  for (const [name, sql] of operations) {
    it(`${name} in the SQL query builder, through fns`, () => {
      const plan = db.sql.public.post
        .select('id')
        .select('score', (f, fns) => fns[name](f.title, 'word'))
        .build();
      expect(db.toSql(plan)).toEqual({
        sql: `SELECT "id" AS "id", ${sql} AS "score" FROM "public"."post"`,
        params: ['word'],
      });
    });

    it(`${name} in the ORM, as a field method and through fns, in orderBy`, () => {
      const method = posts.select('id').orderBy((p) => p.title[name]('word').asc());
      const fn = posts.select('id').orderBy((p, { fns }) => fns[name](p.title, 'word').asc());
      const expected = {
        sql: `SELECT "post"."id" AS "id" FROM "public"."post" ORDER BY ${sql} ASC`,
        params: ['word'],
      };
      expect(db.toSql(method.prepared.all().plan)).toEqual(expected);
      expect(db.toSql(fn.prepared.all().plan)).toEqual(expected);
    });
  }

  for (const [name, sql] of predicates) {
    it(`${name} in the SQL query builder, through fns`, () => {
      const plan = db.sql.public.post
        .select('id')
        .where((f, fns) => fns[name](f.title, 'word'))
        .build();
      expect(db.toSql(plan)).toEqual({
        sql: `SELECT "id" AS "id" FROM "public"."post" WHERE ${sql}`,
        params: ['word'],
      });
    });

    it(`${name} in the ORM, as a field method and through fns, in where`, () => {
      const method = posts.select('id').where((p) => p.title[name]('word'));
      const fn = posts.select('id').where((p, { fns }) => fns[name](p.title, 'word'));
      const expected = {
        sql: `SELECT "post"."id" AS "id" FROM "public"."post" WHERE ${sql}`,
        params: ['word'],
      };
      expect(db.toSql(method.prepared.all().plan)).toEqual(expected);
      expect(db.toSql(fn.prepared.all().plan)).toEqual(expected);
    });
  }

  it('compares two columns, a nullable one first, and wraps the operation it compares', () => {
    const plan = posts
      .select('id')
      .where((p) => p.body.trgmSimilarity(p.title).gt(0.5))
      .prepared.all().plan;
    expect(db.toSql(plan)).toEqual({
      sql: 'SELECT "post"."id" AS "id" FROM "public"."post" WHERE (similarity("post"."body", "post"."title")) > $1',
      params: [0.5],
    });
  });
});

describe('the nullability of a result', () => {
  const operandCounts = {
    trgmSimilarity: 2,
    trgmWordSimilarity: 2,
    trgmStrictWordSimilarity: 2,
    trgmSimilar: 2,
    trgmWordSimilar: 2,
    trgmStrictWordSimilar: 2,
    trgmDistance: 2,
    trgmWordDistance: 2,
    trgmStrictWordDistance: 2,
  };
  const operand = (nullable: boolean) => ({
    returnType: { codecId: 'pg/text@1', nullable },
    buildAst: () => ParamRef.of(null, { codec: { codecId: 'pg/text@1' } }),
  });

  it('covers every operation of the package', () => {
    expect(Object.keys(pgTrgm.queryOperations?.() ?? {}).sort()).toEqual(
      Object.keys(operandCounts).sort(),
    );
  });

  it.each(Object.entries(operandCounts))('%s is nullable when any operand is', (name, count) => {
    const impl = pgTrgm.queryOperations?.()[name]?.impl;
    if (impl === undefined) return expect.unreachable(`${name} is not registered`);
    const resultNullable = (nullableIndex: number) =>
      Reflect.apply(
        impl,
        undefined,
        Array.from({ length: count }, (_, index) => operand(index === nullableIndex)),
      ).returnType.nullable;

    expect({
      noneNullable: resultNullable(-1),
      eachNullable: Array.from({ length: count }, (_, index) => resultNullable(index)),
    }).toEqual({ noneNullable: false, eachNullable: Array(count).fill(true) });
  });
});
