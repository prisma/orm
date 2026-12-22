import postgres from '@internal/postgres/runtime';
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
