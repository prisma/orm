import postgres from '@internal/postgres/runtime';
import { ParamRef } from '@internal/sql-relational-core/ast';
import { describe, expect, it } from 'vitest';
import unaccent from '../src/exports/runtime';
import { contract } from './fixtures/contract';

const db = postgres({ contract, extensions: [unaccent] });
const people = db.orm.public.Person;

describe('the SQL unaccent renders', () => {
  it('in the SQL query builder, selected through fns', () => {
    const plan = db.sql.public.person
      .select('id')
      .select('plain', (f, fns) => fns.unaccent(f.name))
      .build();
    expect(db.toSql(plan)).toEqual({
      sql: 'SELECT "id" AS "id", unaccent("person"."name") AS "plain" FROM "public"."person"',
      params: [],
    });
  });

  it('in the SQL query builder, inside ilike on both sides', () => {
    const plan = db.sql.public.person
      .select('id')
      .where((f, fns) => fns.ilike(fns.unaccent(f.name), fns.unaccent('%José%')))
      .build();
    expect(db.toSql(plan)).toEqual({
      sql: 'SELECT "id" AS "id" FROM "public"."person" WHERE unaccent("person"."name") ILIKE unaccent($1)',
      params: ['%José%'],
    });
  });

  it('in the ORM, inside ilike through fns', () => {
    const plan = people
      .select('id')
      .where((p, { fns }) => fns.ilike(fns.unaccent(p.name), '%jose%'))
      .prepared.all().plan;
    expect(db.toSql(plan)).toEqual({
      sql: 'SELECT "person"."id" AS "id" FROM "public"."person" WHERE unaccent("person"."name") ILIKE $1',
      params: ['%jose%'],
    });
  });

  it('in the ORM, as a field method compared with eq, and in orderBy', () => {
    const plan = people
      .select('id')
      .where((p) => p.name.unaccent().eq('Jose'))
      .orderBy((p) => p.nickname.unaccent().asc())
      .prepared.all().plan;
    expect(db.toSql(plan)).toEqual({
      sql: 'SELECT "person"."id" AS "id" FROM "public"."person" WHERE (unaccent("person"."name")) = $1 ORDER BY unaccent("person"."nickname") ASC',
      params: ['Jose'],
    });
  });
});

describe('the nullability of a result', () => {
  const operandCounts = {
    unaccent: 1,
  };
  const operand = (nullable: boolean) => ({
    returnType: { codecId: 'pg/text@1', nullable },
    buildAst: () => ParamRef.of(null, { codec: { codecId: 'pg/text@1' } }),
  });

  it('covers every operation of the package', () => {
    expect(Object.keys(unaccent.queryOperations?.() ?? {}).sort()).toEqual(
      Object.keys(operandCounts).sort(),
    );
  });

  it.each(Object.entries(operandCounts))('%s is nullable when any operand is', (name, count) => {
    const impl = unaccent.queryOperations?.()[name]?.impl;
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
