import { createPostgresAdapter } from '@internal/adapter-postgres/adapter';
import { ColumnRef } from '@internal/sql-relational-core/ast';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { describe, expect, it } from 'vitest';
import type { PostgresContract } from '../../../3-targets/postgres/2-adapter/src/core/types';
import { orm } from '../src/orm';
import {
  baseContract,
  createCollectionFor,
  createReturningCollectionFor,
  withoutCapabilityKeys,
  withReturningCapability,
} from './collection-fixtures';
import type { Contract as OnUpdateContract } from './fixtures/on-update-only/generated/contract';
import onUpdateContractJson from './fixtures/on-update-only/generated/contract.json' with {
  type: 'json',
};
import { buildTestContextFromContract, createMockRuntime, type MockRuntime } from './helpers';

const adapter = createPostgresAdapter();
const withoutReturning = withoutCapabilityKeys(baseContract, ['returning']);

function statements(runtime: MockRuntime, contract: unknown = withReturningCapability()) {
  return runtime.executions.map(({ plan }) => ({
    sql: adapter.lower(plan.ast, { contract: contract as PostgresContract, params: plan.params })
      .sql,
    params: plan.params,
  }));
}

const postSet =
  'UPDATE "public"."posts" SET "title" = $1, "user_id" = "posts"."views", "views" = ("posts"."views" + 1)';

describe('updateFirst with a callback', () => {
  it('sets a plain value as a parameter and expressions as SQL in one UPDATE … RETURNING', async () => {
    const { collection, runtime } = createReturningCollectionFor('Post');
    runtime.setNextResults([[{ id: 1, title: 'Draft' }]]);

    const row = await collection
      .where({ id: 1 })
      .select('id', 'title')
      .updateFirst((p, { fns }) => ({
        title: 'Draft',
        userId: p.views,
        views: fns.raw`${p.views} + 1`.returns('pg/int4@1'),
      }));

    expect({ row, statements: statements(runtime) }).toEqual({
      row: { id: 1, title: 'Draft' },
      statements: [
        {
          sql: `${postSet} WHERE ("posts"."id" = $2) RETURNING "posts"."id", "posts"."title"`,
          params: ['Draft', 1],
        },
      ],
    });
  });

  it('without RETURNING reads the key, updates and reads the row back', async () => {
    const { collection, runtime } = createCollectionFor('Post', withoutReturning);
    runtime.setNextResults([[{ id: 1 }], [{ id: 1, title: 'Draft' }]]);
    runtime.setNextStats([{ affectedRows: 1 }]);

    const row = await collection
      .where({ id: 1 })
      .select('id', 'title')
      .updateFirst((p, { fns }) => ({
        title: 'Draft',
        userId: p.views,
        views: fns.raw`${p.views} + 1`.returns('pg/int4@1'),
      }));

    expect({ row, statements: statements(runtime, withoutReturning) }).toEqual({
      row: { id: 1, title: 'Draft' },
      statements: [
        {
          sql: 'SELECT "posts"."id" AS "id" FROM "public"."posts" WHERE ("posts"."id" = $1)',
          params: [1],
        },
        {
          sql: `${postSet} WHERE (("posts"."id" = $2) AND ("posts"."id" = $3))`,
          params: ['Draft', 1, 1],
        },
        {
          sql: 'SELECT "posts"."id" AS "id", "posts"."title" AS "title" FROM "public"."posts" WHERE ("posts"."id" = $1)',
          params: [1],
        },
      ],
    });
  });

  it('runs a relation callback beside an expression: the UPDATE, then the INSERT', async () => {
    const { collection, runtime } = createReturningCollectionFor('User');
    runtime.setNextResults([[{ id: 1, name: 'ada@example.com' }], [{ id: 10 }]]);

    const row = await collection
      .where({ id: 1 })
      .select('id', 'name')
      .updateFirst((u) => ({
        name: u.email,
        posts: (posts) => posts.create([{ id: 10, title: 'First', views: 0 }]),
      }));

    expect({ row, statements: statements(runtime) }).toEqual({
      row: { id: 1, name: 'ada@example.com' },
      statements: [
        {
          sql: 'UPDATE "public"."users" SET "name" = "users"."email" WHERE ("users"."id" = $1) RETURNING "users"."id", "users"."name"',
          params: [1],
        },
        {
          sql: 'INSERT INTO "public"."posts" ("id", "title", "views", "user_id") VALUES ($1, $2, $3, $4)',
          params: [10, 'First', 0, 1],
        },
      ],
    });
  });

  it('with an empty object sends and returns what updateFirst({}) does', async () => {
    const run = async (empty: boolean) => {
      const { collection, runtime } = createReturningCollectionFor('User');
      runtime.setNextResults([[{ id: 1, name: 'Ada' }]]);
      const users = collection.where({ id: 1 }).select('id', 'name');
      const row = await (empty ? users.updateFirst(() => ({})) : users.updateFirst({}));
      return { row, statements: statements(runtime) };
    };

    const select =
      'SELECT "users"."id" AS "id", "users"."name" AS "name" FROM "public"."users" WHERE ("users"."id" = $1)';
    const sent = { row: { id: 1, name: 'Ada' }, statements: [{ sql: select, params: [1] }] };
    expect([await run(true), await run(false)]).toEqual([sent, sent]);
  });

  it('sets the update defaults after the returned values', async () => {
    const contract = new PostgresContractSerializer().deserializeContract<OnUpdateContract>(
      onUpdateContractJson,
    );
    const runtime = createMockRuntime();
    const events = orm({ runtime, context: buildTestContextFromContract(contract) }).public.Event;
    runtime.setNextResults([[{ id: 1 }]]);

    await events.where({ id: 1 }).updateFirst((e) => ({ touchedBy: e.revision }));

    expect(statements(runtime, contract)).toEqual([
      {
        sql: 'UPDATE "public"."event" SET "touchedBy" = "event"."revision", "revision" = $1 WHERE ("event"."id" = $2) RETURNING "event"."id", "event"."revision", "event"."touchedBy"',
        params: [expect.any(String), 1],
      },
    ]);
  });

  it('refuses to set a key column by an expression without RETURNING, before any statement', async () => {
    const { collection, runtime } = createCollectionFor('User', withoutReturning);

    await expect(
      collection
        .where({ name: 'Ada' })
        .updateFirst((u, { fns }) => ({ id: fns.raw`${u.id} + 1`.returns('pg/int4@1') })),
    ).rejects.toMatchObject({ code: 'ORM.CAPABILITY_MISSING' });
    expect(runtime.executions).toEqual([]);
  });

  it('refuses the foreign key of a relation set by an expression beside a callback on it', async () => {
    const { collection, runtime } = createReturningCollectionFor('Post');

    await expect(
      collection.where({ id: 1 }).updateFirst((p) => ({
        userId: p.views,
        author: (author) => author.connect({ id: 2 }),
      })),
    ).rejects.toMatchObject({ code: 'ORM.ARGUMENT_INVALID' });
    expect(runtime.executions).toEqual([]);
  });

  it('rejects with the error its callback throws, and sends no statement', async () => {
    const { collection, runtime } = createReturningCollectionFor('Post');
    const failure = new Error('callback failed');

    await expect(
      collection.where({ id: 1 }).updateFirst(() => {
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(runtime.executions).toEqual([]);
  });
});

describe('updateFirst with an expression in the object form', () => {
  it('sets the expression as SQL and a plain value as a parameter', async () => {
    const { collection, runtime } = createReturningCollectionFor('Post');
    runtime.setNextResults([[{ id: 1, title: 'Draft' }]]);

    const row = await collection
      .where({ id: 1 })
      .select('id', 'title')
      .updateFirst({
        title: 'Draft',
        views: {
          returnType: { codecId: 'pg/int4@1', nullable: false },
          buildAst: () => ColumnRef.of('posts', 'user_id'),
        },
      });

    expect({ row, statements: statements(runtime) }).toEqual({
      row: { id: 1, title: 'Draft' },
      statements: [
        {
          sql: 'UPDATE "public"."posts" SET "title" = $1, "views" = "posts"."user_id" WHERE ("posts"."id" = $2) RETURNING "posts"."id", "posts"."title"',
          params: ['Draft', 1],
        },
      ],
    });
  });

  it('refuses to set a key column by an expression without RETURNING, before any statement', async () => {
    const { collection, runtime } = createCollectionFor('Post', withoutReturning);

    await expect(
      collection.where({ id: 1 }).updateFirst({
        id: {
          returnType: { codecId: 'pg/int4@1', nullable: false },
          buildAst: () => ColumnRef.of('posts', 'views'),
        },
      }),
    ).rejects.toMatchObject({ code: 'ORM.CAPABILITY_MISSING' });
    expect(runtime.executions).toEqual([]);
  });
});
