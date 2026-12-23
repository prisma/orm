import citext from '@internal/extension-citext/runtime';
import postgres from '@internal/postgres/runtime';
import { describe, expect, it } from 'vitest';
import pgcrypto from '../src/exports/runtime';
import { varcharContract } from './fixtures/varchar-contract';

const db = postgres({ contract: varcharContract, extensions: [pgcrypto, citext] });

describe('pgcrypto on varchar, char and citext fields', () => {
  it('renders operations in the SQL query builder', () => {
    const plan = db.sql.public.tag
      .select((f, fns) => ({
        digest: fns.pgcryptoDigest(f.label, f.name),
        hash: fns.pgcryptoCrypt(f.code, f.name),
      }))
      .build();

    expect(db.toSql(plan)).toEqual({
      sql: 'SELECT digest("tag"."label", "tag"."name") AS "digest", crypt("tag"."code", "tag"."name") AS "hash" FROM "public"."tag"',
      params: [],
    });
  });

  it('writes a hash into a varchar column through fns.raw', () => {
    const password = 'correct horse';
    const plan = db.sql.public.tag
      .update((_, fns) => ({
        name: fns.raw`${fns.pgcryptoCrypt(password, fns.pgcryptoGenSalt('bf', 12))}`.returns(
          'sql/varchar@1',
        ),
      }))
      .where((f, fns) => fns.eq(f.id, 1))
      .build();

    expect(db.toSql(plan)).toEqual({
      sql: 'UPDATE "public"."tag" SET "name" = crypt($1, gen_salt($2, $3)) WHERE "tag"."id" = $4',
      params: ['correct horse', 'bf', 12, 1],
    });
  });
});
