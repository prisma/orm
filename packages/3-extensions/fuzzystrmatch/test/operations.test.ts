import postgres from '@internal/postgres/runtime';
import { ParamRef } from '@internal/sql-relational-core/ast';
import { describe, expect, it } from 'vitest';
import fuzzystrmatch from '../src/exports/runtime';
import { contract } from './fixtures/contract';

const db = postgres({ contract, extensions: [fuzzystrmatch] });
const people = db.orm.public.Person;

const comparisons = [
  ['fuzzyLevenshtein', 'levenshtein("person"."name", $1)'],
  ['fuzzyDifference', 'difference("person"."name", $1)'],
] as const;

const codes = [
  ['fuzzySoundex', 'soundex("person"."name")'],
  ['fuzzyDmetaphone', 'dmetaphone("person"."name")'],
  ['fuzzyDmetaphoneAlt', 'dmetaphone_alt("person"."name")'],
] as const;

const selected = (sql: string, params: readonly unknown[]) => ({
  sql: `SELECT "id" AS "id", ${sql} AS "result" FROM "public"."person"`,
  params,
});

const ordered = (sql: string, params: readonly unknown[]) => ({
  sql: `SELECT "person"."id" AS "id" FROM "public"."person" ORDER BY ${sql} ASC`,
  params,
});

describe('the SQL each fuzzystrmatch operation renders', () => {
  for (const [name, sql] of comparisons) {
    it(`${name} in the SQL query builder through fns, and in the ORM as a method and through fns`, () => {
      const plan = db.sql.public.person
        .select('id')
        .select('result', (f, fns) => fns[name](f.name, 'Jon'))
        .build();
      const method = people.select('id').orderBy((p) => p.name[name]('Jon').asc());
      const fn = people.select('id').orderBy((p, { fns }) => fns[name](p.name, 'Jon').asc());

      expect(db.toSql(plan)).toEqual(selected(sql, ['Jon']));
      expect(db.toSql(method.prepared.all().plan)).toEqual(ordered(sql, ['Jon']));
      expect(db.toSql(fn.prepared.all().plan)).toEqual(ordered(sql, ['Jon']));
    });
  }

  for (const [name, sql] of codes) {
    it(`${name} in the SQL query builder through fns, and in the ORM as a method and through fns`, () => {
      const plan = db.sql.public.person
        .select('id')
        .select('result', (f, fns) => fns[name](f.name))
        .build();
      const method = people.select('id').orderBy((p) => p.name[name]().asc());
      const fn = people.select('id').orderBy((p, { fns }) => fns[name](p.name).asc());

      expect(db.toSql(plan)).toEqual(selected(sql, []));
      expect(db.toSql(method.prepared.all().plan)).toEqual(ordered(sql, []));
      expect(db.toSql(fn.prepared.all().plan)).toEqual(ordered(sql, []));
    });
  }

  it('fuzzyLevenshteinLessEqual in the SQL query builder through fns, and in the ORM as a method and through fns', () => {
    const sql = 'levenshtein_less_equal("person"."name", $1, $2)';
    const plan = db.sql.public.person
      .select('id')
      .select('result', (f, fns) => fns.fuzzyLevenshteinLessEqual(f.name, 'Jon', 2))
      .build();
    const method = people
      .select('id')
      .orderBy((p) => p.name.fuzzyLevenshteinLessEqual('Jon', 2).asc());
    const fn = people
      .select('id')
      .orderBy((p, { fns }) => fns.fuzzyLevenshteinLessEqual(p.name, 'Jon', 2).asc());

    expect(db.toSql(plan)).toEqual(selected(sql, ['Jon', 2]));
    expect(db.toSql(method.prepared.all().plan)).toEqual(ordered(sql, ['Jon', 2]));
    expect(db.toSql(fn.prepared.all().plan)).toEqual(ordered(sql, ['Jon', 2]));
  });

  it('fuzzyMetaphone in the SQL query builder through fns, and in the ORM as a method and through fns', () => {
    const sql = 'metaphone("person"."name", $1)';
    const plan = db.sql.public.person
      .select('id')
      .select('result', (f, fns) => fns.fuzzyMetaphone(f.name, 4))
      .build();
    const method = people.select('id').orderBy((p) => p.name.fuzzyMetaphone(4).asc());
    const fn = people.select('id').orderBy((p, { fns }) => fns.fuzzyMetaphone(p.name, 4).asc());

    expect(db.toSql(plan)).toEqual(selected(sql, [4]));
    expect(db.toSql(method.prepared.all().plan)).toEqual(ordered(sql, [4]));
    expect(db.toSql(fn.prepared.all().plan)).toEqual(ordered(sql, [4]));
  });

  it('compares a code with the code of a value, through fns', () => {
    const plan = people
      .select('id')
      .where((p, { fns }) => fns.eq(fns.fuzzySoundex(p.name), fns.fuzzySoundex('Jon')))
      .prepared.all().plan;
    expect(db.toSql(plan)).toEqual({
      sql: 'SELECT "person"."id" AS "id" FROM "public"."person" WHERE (soundex("person"."name")) = soundex($1)',
      params: ['Jon'],
    });
  });

  it('compares two columns, a nullable one first, and wraps the operation it compares', () => {
    const plan = people
      .select('id')
      .where((p) => p.nickname.fuzzyLevenshtein(p.name).lte(2))
      .prepared.all().plan;
    expect(db.toSql(plan)).toEqual({
      sql: 'SELECT "person"."id" AS "id" FROM "public"."person" WHERE (levenshtein("person"."nickname", "person"."name")) <= $1',
      params: [2],
    });
  });
});

describe('the nullability of a result', () => {
  const operandCounts = {
    fuzzyLevenshtein: 2,
    fuzzyLevenshteinLessEqual: 3,
    fuzzySoundex: 1,
    fuzzyDifference: 2,
    fuzzyMetaphone: 2,
    fuzzyDmetaphone: 1,
    fuzzyDmetaphoneAlt: 1,
  };
  const operand = (nullable: boolean) => ({
    returnType: { codecId: 'pg/text@1', nullable },
    buildAst: () => ParamRef.of(null, { codec: { codecId: 'pg/text@1' } }),
  });

  it('covers every operation of the package', () => {
    expect(Object.keys(fuzzystrmatch.queryOperations?.() ?? {}).sort()).toEqual(
      Object.keys(operandCounts).sort(),
    );
  });

  it.each(Object.entries(operandCounts))('%s is nullable when any operand is', (name, count) => {
    const impl = fuzzystrmatch.queryOperations?.()[name]?.impl;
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
