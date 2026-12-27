import { timeouts, withClient, withDevDatabase } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { prisma7PostgresBinding } from '../src/core/prisma7-binding';

type Comparison = Parameters<typeof prisma7PostgresBinding.indexPredicate>[0][number];

const postStatus = {
  namespaceId: 'public',
  typeName: 'post_status',
  members: [{ value: 'ACTIVE' }, { value: 'old one' }],
};
const path = { namespaceId: 'Auth', typeName: 'path', members: [{ value: 'A' }] };
const role = { namespaceId: 'Auth', typeName: 'Role', members: [{ value: 'ADMIN' }] };

const compare = (
  columnName: string,
  dataType: string,
  value: Comparison['value'],
  rest: Partial<Comparison> = {},
): Comparison => ({
  columnName,
  column: { dataType },
  list: false,
  nativeEnum: undefined,
  not: false,
  value,
  ...rest,
});
const isNull = { kind: 'null' } as const;
const boolean = (value: boolean) => ({ kind: 'boolean', value }) as const;
const number = (value: string) => ({ kind: 'number', value }) as const;
const string = (value: string) => ({ kind: 'string', value }) as const;
const not = { not: true };

/** Each predicate as Prisma 7.10.1 writes it, with the comparisons it wrote it from. */
const predicates: Readonly<Record<string, readonly Comparison[]>> = {
  '"deleted" = false': [compare('deleted', 'pg/bool', boolean(false))],
  '"deleted" != true': [compare('deleted', 'pg/bool', boolean(true), not)],
  '"deletedAt" IS NULL': [compare('deletedAt', 'pg/timestamp', isNull)],
  '"tags" IS NOT NULL': [compare('tags', 'pg/text', isNull, { ...not, list: true })],
  '"title" = \'it\'\'s a "b\\c"\'': [compare('title', 'pg/text', string('it\'s a "b\\c"'))],
  '"title" != \'\'': [compare('title', 'pg/text', string(''), not)],
  '"code" = \'x\'': [compare('code', 'pg/varchar', string('x'))],
  '"shortName" != \'x\'': [compare('shortName', 'pg/varchar', string('x'), not)],
  '"order" = \'x\'': [compare('order', 'pg/text', string('x'))],
  '"likes" = 2147483647': [compare('likes', 'pg/int4', number('2147483647'))],
  '"likes" != -2147483648': [compare('likes', 'pg/int4', number('-2147483648'), not)],
  '"small" = 0': [compare('small', 'pg/int2', number('0'))],
  '"small" = -5': [compare('small', 'pg/int2', number('-5'))],
  '"big" = 10': [compare('big', 'pg/int8', number('10'))],
  '"big" = -10': [compare('big', 'pg/int8', number('-10'))],
  '"status" = \'old one\'': [
    compare('status', 'pg/enum', string('old one'), { nativeEnum: postStatus }),
  ],
  '"role" != \'ADMIN\'': [
    compare('role', 'pg/enum', string('ADMIN'), { ...not, nativeEnum: role }),
  ],
  '"route" = \'A\'': [compare('route', 'pg/enum', string('A'), { nativeEnum: path })],
  '"deleted" = false AND "deletedAt" IS NULL AND "likes" = 3': [
    compare('deleted', 'pg/bool', boolean(false)),
    compare('deletedAt', 'pg/timestamp', isNull),
    compare('likes', 'pg/int4', number('3')),
  ],
};

const tables = `
  CREATE SCHEMA "Auth";
  CREATE TYPE "post_status" AS ENUM ('ACTIVE', 'old one');
  CREATE TYPE "Auth"."Role" AS ENUM ('ADMIN');
  CREATE TYPE "Auth"."path" AS ENUM ('A');
  CREATE TABLE "Post" (
    "id" INTEGER NOT NULL, "deleted" BOOLEAN NOT NULL, "deletedAt" TIMESTAMP(3), "tags" TEXT[],
    "title" TEXT NOT NULL, "code" VARCHAR(20) NOT NULL, "shortName" VARCHAR(20) NOT NULL,
    "order" TEXT NOT NULL, "likes" INTEGER NOT NULL, "small" SMALLINT NOT NULL, "big" BIGINT NOT NULL,
    "status" "post_status" NOT NULL, "role" "Auth"."Role" NOT NULL, "route" "Auth"."path" NOT NULL
  );`;

describe('the predicate the Prisma 7 binding states for an index', () => {
  it(
    'is the text PostgreSQL stores for the predicate Prisma 7 writes',
    async () => {
      const written = Object.keys(predicates);
      const stored = await withDevDatabase(({ connectionString }) =>
        withClient(connectionString, async (client) => {
          await client.query(tables);
          for (const [position, predicate] of written.entries()) {
            await client.query(`CREATE INDEX "i${position}" ON "Post"("id") WHERE (${predicate})`);
          }
          const { rows } = await client.query<{ name: string; predicate: string }>(
            `SELECT indexrelid::regclass::text AS name, pg_get_expr(indpred, indrelid) AS predicate
             FROM pg_index WHERE indpred IS NOT NULL`,
          );
          return new Map(rows.map(({ name, predicate }) => [name, predicate]));
        }),
      );
      expect(
        written.map((text) => prisma7PostgresBinding.indexPredicate(predicates[text] ?? [])),
      ).toEqual(written.map((_, position) => stored.get(`i${position}`)));
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'is not stated for an enum in public with the name of a pg_catalog type',
    async () => {
      const { names, printed } = await withDevDatabase(({ connectionString }) =>
        withClient(connectionString, async (client) => {
          const types = await client.query<{ name: string }>(
            `SELECT typname AS name FROM pg_type WHERE typnamespace = 'pg_catalog'::regnamespace`,
          );
          await client.query(`CREATE TYPE public.path AS ENUM ('A')`);
          const formatted = await client.query<{ type: string }>(
            `SELECT format_type('public.path'::regtype, NULL) AS type`,
          );
          return {
            names: types.rows.map(({ name }) => name),
            printed: formatted.rows[0]?.type,
          };
        }),
      );
      const statedFor = (typeName: string) =>
        prisma7PostgresBinding.indexPredicate([
          compare('role', 'pg/enum', string('ADMIN'), {
            nativeEnum: { ...role, namespaceId: 'public', typeName },
          }),
        ]);

      expect(printed).toBe('public.path');
      expect(names).toContain('path');
      expect(names.filter((name) => statedFor(name) !== undefined)).toEqual([]);
      expect(statedFor('paths')).toBe(`(role = 'ADMIN'::paths)`);
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'quotes the keywords PostgreSQL quotes, and is not stated for those only some versions quote',
    async () => {
      const keywords = await withDevDatabase(({ connectionString }) =>
        withClient(connectionString, async (client) => {
          const { rows } = await client.query<{ word: string; quoted: string }>(
            'SELECT word, quote_ident(word) AS quoted FROM pg_get_keywords() ORDER BY word',
          );
          return rows;
        }),
      );
      const stated = keywords.map(({ word, quoted }) => ({
        word,
        quoted,
        predicate: prisma7PostgresBinding.indexPredicate([compare(word, 'pg/text', isNull)]),
      }));
      expect(
        stated.filter(
          ({ quoted, predicate }) => predicate !== undefined && predicate !== `(${quoted} IS NULL)`,
        ),
      ).toEqual([]);
      expect(
        stated.filter(({ predicate }) => predicate === undefined).map(({ word }) => word),
      ).toEqual(
        [
          'json',
          'json_array',
          'json_arrayagg',
          'json_exists',
          'json_object',
          'json_objectagg',
          'json_query',
          'json_scalar',
          'json_serialize',
          'json_table',
          'json_value',
          'merge_action',
          'system_user',
        ].filter((word) => keywords.some((keyword) => keyword.word === word)),
      );
    },
    timeouts.spinUpPpgDev,
  );
});
