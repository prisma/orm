import citext from '@internal/extension-citext/runtime';
import postgres from '@internal/postgres/runtime';
import { describe, expect, it } from 'vitest';
import unaccent from '../src/exports/runtime';
import { varcharContract } from './fixtures/varchar-contract';

const db = postgres({ contract: varcharContract, extensions: [unaccent, citext] });

describe('unaccent on varchar, char and citext fields', () => {
  it('renders on a varchar field, as a method and through fns', () => {
    const tags = db.orm.public.Tag;
    const method = tags.select('id').where((p) => p.name.unaccent().eq('cafe'));
    const fn = tags.select('id').where((p, { fns }) => fns.eq(fns.unaccent(p.name), 'cafe'));
    const expected = {
      sql: 'SELECT "tag"."id" AS "id" FROM "public"."tag" WHERE (unaccent("tag"."name")) = $1',
      params: ['cafe'],
    };
    expect(db.toSql(method.prepared.all().plan)).toEqual(expected);
    expect(db.toSql(fn.prepared.all().plan)).toEqual(expected);
  });

  it('renders on char and citext fields in the SQL query builder', () => {
    const plan = db.sql.public.tag
      .select((f, fns) => ({ code: fns.unaccent(f.code), label: fns.unaccent(f.label) }))
      .build();
    expect(db.toSql(plan)).toEqual({
      sql: 'SELECT unaccent("tag"."code") AS "code", unaccent("tag"."label") AS "label" FROM "public"."tag"',
      params: [],
    });
  });
});
