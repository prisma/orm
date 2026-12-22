import citext from '@internal/extension-citext/runtime';
import postgres from '@internal/postgres/runtime';
import { describe, expect, it } from 'vitest';
import fuzzystrmatch from '../src/exports/runtime';
import { varcharContract } from './fixtures/varchar-contract';

const db = postgres({ contract: varcharContract, extensions: [fuzzystrmatch, citext] });

describe('fuzzystrmatch on varchar, char and citext fields', () => {
  it('renders an operation on a varchar field, as a method and through fns', () => {
    const tags = db.orm.public.Tag;
    const method = tags.select('id').where((p) => p.name.fuzzyLevenshtein('word').lte(1));
    const fn = tags
      .select('id')
      .where((p, { fns }) => fns.lte(fns.fuzzyLevenshtein(p.name, 'word'), 1));
    const expected = {
      sql: 'SELECT "tag"."id" AS "id" FROM "public"."tag" WHERE (levenshtein("tag"."name", $1)) <= $2',
      params: ['word', 1],
    };
    expect(db.toSql(method.prepared.all().plan)).toEqual(expected);
    expect(db.toSql(fn.prepared.all().plan)).toEqual(expected);
  });

  it('renders operations on char and citext fields in the SQL query builder', () => {
    const plan = db.sql.public.tag
      .select((f, fns) => ({
        soundex: fns.fuzzySoundex(f.code),
        difference: fns.fuzzyDifference(f.label, f.name),
      }))
      .build();
    expect(db.toSql(plan)).toEqual({
      sql: 'SELECT soundex("tag"."code") AS "soundex", difference("tag"."label", "tag"."name") AS "difference" FROM "public"."tag"',
      params: [],
    });
  });
});
