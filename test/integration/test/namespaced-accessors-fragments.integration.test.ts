import { field, type } from '@internal/postgres/contract-builder';
import postgres from '@internal/postgres/runtime';
import { contractFromJson } from '@internal/postgres/static';
import type { CollectionRowOf } from '@internal/sql-orm-client';
import { timeouts, withDevDatabase } from '@repo/test-utils';
import { Client } from 'pg';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { Contract } from './namespaced-accessors/fixtures/generated/contract';
import contractJson from './namespaced-accessors/fixtures/generated/contract.json' with {
  type: 'json',
};

describe('fragments on a contract with the same model name in two namespaces', () => {
  it(
    'type and run a fragment against the namespace of the collection it is applied to',
    async () => {
      await withDevDatabase(async ({ connectionString }) => {
        const client = new Client({ connectionString });
        await client.connect();
        const db = postgres({ contract: contractFromJson<Contract>(contractJson) });
        try {
          await client.query('create schema if not exists auth');
          await client.query(
            'create table "public"."users" (id int4 primary key, email text not null)',
          );
          await client.query(
            'create table "auth"."users" (id int4 primary key, token text not null)',
          );
          await client.query(`insert into "public"."users" values (1, 'pub@x.io')`);
          await client.query(`insert into "auth"."users" values (1, 'tok-1'), (2, 'tok-2')`);
          await db.connect({ pg: client });
          const { orm, fragment } = db;

          const tokens = orm.auth.User.fragment((users) =>
            users.where((u) => u.token.like('tok-%')).orderBy((u) => u.id.asc()),
          );
          expectTypeOf<keyof CollectionRowOf<ReturnType<typeof tokens>>>().toEqualTypeOf<
            'id' | 'token'
          >();
          expect(await orm.auth.User.with(tokens).all()).toEqual([
            { id: 1, token: 'tok-1' },
            { id: 2, token: 'tok-2' },
          ]);
          const _wrongNamespace = () => {
            // @ts-expect-error public.User has no token, so its rows are not the rows of auth.User
            orm.public.User.with(tokens);
          };
          void _wrongNamespace;

          const withToken = (token: string) =>
            fragment({ token: field.column(type.String()) }, (rows) =>
              rows.where((r) => r.token.eq(token)),
            );
          expect(await orm.auth.User.with(withToken('tok-2')).all()).toEqual([
            { id: 2, token: 'tok-2' },
          ]);
          const _noTokenInPublic = () => {
            // @ts-expect-error public.User has no token field
            orm.public.User.with(withToken('tok-2'));
          };
          void _noTokenInPublic;
          expect(() =>
            (orm.public.User.with as (fragment: unknown) => unknown)(withToken('tok-2')),
          ).toThrow(expect.objectContaining({ code: 'ORM.FIELD_UNKNOWN' }));

          await client.query(
            'create table "public"."notes" (id int4 primary key, body text not null)',
          );
          await client.query(
            'create table "auth"."notes" (id int4 primary key, body text not null)',
          );
          await client.query(`insert into "public"."notes" values (1, 'public note')`);
          await client.query(`insert into "auth"."notes" values (1, 'auth note')`);
          const authNotes = orm.auth.Note.fragment((notes) => notes.orderBy((n) => n.id.asc()));
          expect(await orm.auth.Note.with(authNotes).all()).toEqual([{ id: 1, body: 'auth note' }]);
          const _sameFieldsOtherNamespace = () => {
            // @ts-expect-error public.Note has the same fields, but the fragment was made from auth.Note
            orm.public.Note.with(authNotes);
          };
          void _sameFieldsOtherNamespace;
          expect(() => (orm.public.Note.with as (fragment: unknown) => unknown)(authNotes)).toThrow(
            expect.objectContaining({
              code: 'ORM.ARGUMENT_INVALID',
              message: 'Cannot apply a fragment for auth.Note to a collection of public.Note',
            }),
          );
          const withBody = fragment({ body: field.column(type.String()) }, (rows) =>
            rows.where((r) => r.body.like('%note')),
          );
          expect(await orm.public.Note.with(withBody).all()).toEqual([
            { id: 1, body: 'public note' },
          ]);
          expect(await orm.auth.Note.with(withBody).all()).toEqual([{ id: 1, body: 'auth note' }]);
        } finally {
          await db.close();
          await client.end();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );
});
