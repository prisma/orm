import { createPostgresAdapter } from '@internal/adapter-postgres/adapter';
import { ColumnRef } from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/query-lane-context';
import { describe, expect, it, vi } from 'vitest';
import type { PostgresContract } from '../../../3-targets/postgres/2-adapter/src/core/types';
import { Collection } from '../src/collection';
import type { MutationUpdateInput } from '../src/types';
import { withReturningCapability } from './collection-fixtures';
import { createMockRuntime, getTestContext, type MockRuntime, type TestContract } from './helpers';

type UserUpdate = MutationUpdateInput<TestContract, 'User'>;

const adapter = createPostgresAdapter();
const contract = withReturningCapability();
const context: ExecutionContext<TestContract> = { ...getTestContext(), contract };

const findUser = {
  sql: 'SELECT "users"."id" AS "id", "users"."address" AS "address", "users"."email" AS "email", "users"."invited_by_id" AS "invited_by_id", "users"."name" AS "name" FROM "public"."users" WHERE "users"."id" = $1',
  params: [1],
};

function statements(runtime: MockRuntime) {
  return runtime.executions.map(({ plan }) => ({
    sql: adapter.lower(plan.ast, {
      contract: contract as unknown as PostgresContract,
      params: plan.params,
    }).sql,
    params: plan.params,
  }));
}

function updateUser(input: UserUpdate, withContext: ExecutionContext<TestContract> = context) {
  const runtime = createMockRuntime();
  runtime.setNextResults([
    [{ id: 1, name: 'Ada', email: 'ada@example.com', invitedById: 3 }],
    [{ id: 3 }],
  ]);
  const users = new Collection({ runtime, context: withContext }, 'User', {
    namespaceId: 'public',
  });
  return { runtime, result: users.where({ id: 1 }).updateFirst(input) };
}

describe('updateFirst and updateAll with a callback in a relation callback', () => {
  it.each<[string, UserUpdate, { sql: string; params: unknown[] }[]]>([
    [
      'updateAll on a one-to-many relation',
      {
        posts: (posts) =>
          posts.where({ title: 'Draft' }).updateAll((post, { fns }) => ({
            title: 'Published',
            views: fns.raw`${post.views} + 1`.returns('pg/int4@1'),
          })),
      },
      [
        {
          sql: 'UPDATE "public"."posts" SET "title" = $1, "views" = "posts"."views" + 1 WHERE ("posts"."title" = $2 AND "posts"."user_id" = $3)',
          params: ['Published', 'Draft', 1],
        },
      ],
    ],
    [
      'updateFirst of one row of a one-to-many relation',
      {
        posts: (posts) =>
          posts
            .where({ id: 3 })
            .updateFirst((post) => ({ title: 'Published', views: post.userId })),
      },
      [
        {
          sql: 'SELECT "posts"."id" AS "id" FROM "public"."posts" WHERE ("posts"."id" = $1 AND "posts"."user_id" = $2) LIMIT 1',
          params: [3, 1],
        },
        {
          sql: 'UPDATE "public"."posts" SET "title" = $1, "views" = "posts"."user_id" WHERE ("posts"."id" = $2 AND "posts"."id" = $3 AND "posts"."user_id" = $4)',
          params: ['Published', 3, 3, 1],
        },
      ],
    ],
    [
      'updateFirst on a relation the record holds the key for',
      {
        invitedBy: (inviter) => inviter.updateFirst((user) => ({ name: user.email, email: 'x' })),
      },
      [
        {
          sql: 'SELECT "users"."id" AS "id" FROM "public"."users" WHERE "users"."id" IN (SELECT "users_2"."invited_by_id" AS "invited_by_id" FROM "public"."users" AS "users_2" WHERE "users_2"."id" = $1) LIMIT 1',
          params: [1],
        },
        {
          sql: 'UPDATE "public"."users" SET "name" = "users"."email", "email" = $1 WHERE ("users"."id" = $2 AND "users"."id" IN (SELECT "users_2"."invited_by_id" AS "invited_by_id" FROM "public"."users" AS "users_2" WHERE "users_2"."id" = $3))',
          params: ['x', 3, 1],
        },
      ],
    ],
    [
      'updateAll on a many-to-many relation',
      {
        tags: (tags) =>
          tags.where({ name: 'Go' }).updateAll((tag, { fns }) => ({
            name: fns.raw`upper(${tag.name})`.returns('pg/text@1'),
          })),
      },
      [
        {
          sql: 'UPDATE "public"."tags" SET "name" = upper("tags"."name") WHERE ("tags"."name" = $1 AND "tags"."id" IN (SELECT "user_tags"."tag_id" AS "tag_id" FROM "public"."user_tags" WHERE "user_tags"."user_id" = $2))',
          params: ['Go', 1],
        },
      ],
    ],
    [
      'updateFirst of one row of a many-to-many relation',
      { tags: (tags) => tags.where({ name: 'Go' }).updateFirst(() => ({ name: 'Golang' })) },
      [
        {
          sql: 'SELECT "tags"."id" AS "id" FROM "public"."tags" WHERE ("tags"."name" = $1 AND "tags"."id" IN (SELECT "user_tags"."tag_id" AS "tag_id" FROM "public"."user_tags" WHERE "user_tags"."user_id" = $2)) LIMIT 1',
          params: ['Go', 1],
        },
        {
          sql: 'UPDATE "public"."tags" SET "name" = $1 WHERE ("tags"."name" = $2 AND "tags"."id" = $3 AND "tags"."id" IN (SELECT "user_tags"."tag_id" AS "tag_id" FROM "public"."user_tags" WHERE "user_tags"."user_id" = $4))',
          params: ['Golang', 'Go', 3, 1],
        },
      ],
    ],
  ])(
    '%s sends SQL for an expression and a parameter for a plain value',
    async (_, input, writes) => {
      const { runtime, result } = updateUser(input);
      await result;

      expect(statements(runtime)).toEqual([findUser, ...writes]);
    },
  );

  it('sets the values in the order the callback returned them, with update defaults after them', async () => {
    const { runtime, result } = updateUser(
      { posts: (posts) => posts.updateAll((post) => ({ title: post.title, id: post.views })) },
      {
        ...context,
        applyMutationDefaults: (options) =>
          options.op === 'update' && options.entry === 'posts'
            ? [{ field: 'views', value: 99 }]
            : [],
      },
    );
    await result;

    expect(statements(runtime)).toEqual([
      findUser,
      {
        sql: 'UPDATE "public"."posts" SET "title" = "posts"."title", "id" = "posts"."views", "views" = $1 WHERE "posts"."user_id" = $2',
        params: [99, 1],
      },
    ]);
  });

  it('sends no statement for the relation when the callback returns an empty object', async () => {
    const callback = vi.fn(() => ({}));
    const { runtime, result } = updateUser({ posts: (posts) => posts.updateAll(callback) });
    await result;

    expect({ calls: callback.mock.calls.length, statements: statements(runtime) }).toEqual({
      calls: 1,
      statements: [findUser],
    });
  });

  it('has called the callback when updateAll returns inside the relation callback', async () => {
    const callback = vi.fn(() => ({ title: 'Published' }));
    let callsAtReturn = 0;
    const { result } = updateUser({
      posts: (posts) => {
        const write = posts.updateAll(callback);
        callsAtReturn = callback.mock.calls.length;
        return write;
      },
    });
    await result;

    expect({ callsAtReturn, calls: callback.mock.calls.length }).toEqual({
      callsAtReturn: 1,
      calls: 1,
    });
  });

  it('refuses the parent link set by an expression, before any statement', async () => {
    const { runtime, result } = updateUser({
      posts: (posts) =>
        posts.updateAll((post) => ({ userId: post.views }) as unknown as Record<string, never>),
    });

    await expect(result).rejects.toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message:
          'updateAll() nested mutation for relation "posts" cannot set "userId", which links the related rows to their parent',
        meta: {
          kind: 'updateAll',
          relation: 'posts',
          problem: 'parent-link-column',
          fields: ['userId'],
        },
      }),
    );
    expect(runtime.executions).toEqual([]);
  });

  it('rejects with the error the callback throws, before any statement', async () => {
    const failure = new Error('callback failed');
    const { runtime, result } = updateUser({
      posts: (posts) =>
        posts.updateAll(() => {
          throw failure;
        }),
    });

    await expect(result).rejects.toBe(failure);
    expect(runtime.executions).toEqual([]);
  });
});

const userIdOfPost = {
  returnType: { codecId: 'pg/int4@1', nullable: false },
  buildAst: () => ColumnRef.of('posts', 'user_id'),
} as const;

describe("the object form of a relation's updateFirst and updateAll with an expression", () => {
  it('updateAll sends the expression as SQL and a plain value as a parameter', async () => {
    const { runtime, result } = updateUser({
      posts: (posts) =>
        posts.where({ title: 'Draft' }).updateAll({ title: 'Published', views: userIdOfPost }),
    });
    await result;

    expect(statements(runtime)).toEqual([
      findUser,
      {
        sql: 'UPDATE "public"."posts" SET "title" = $1, "views" = "posts"."user_id" WHERE ("posts"."title" = $2 AND "posts"."user_id" = $3)',
        params: ['Published', 'Draft', 1],
      },
    ]);
  });

  it('updateFirst sends the expression as SQL and a plain value as a parameter', async () => {
    const { runtime, result } = updateUser({
      posts: (posts) =>
        posts.where({ id: 3 }).updateFirst({ title: 'Published', views: userIdOfPost }),
    });
    await result;

    expect(statements(runtime)).toEqual([
      findUser,
      {
        sql: 'SELECT "posts"."id" AS "id" FROM "public"."posts" WHERE ("posts"."id" = $1 AND "posts"."user_id" = $2) LIMIT 1',
        params: [3, 1],
      },
      {
        sql: 'UPDATE "public"."posts" SET "title" = $1, "views" = "posts"."user_id" WHERE ("posts"."id" = $2 AND "posts"."id" = $3 AND "posts"."user_id" = $4)',
        params: ['Published', 3, 3, 1],
      },
    ]);
  });

  it('refuses the parent link set by an expression, before any statement', async () => {
    const { runtime, result } = updateUser({
      posts: (posts) =>
        posts.updateAll({ userId: userIdOfPost } as unknown as Record<string, never>),
    });

    await expect(result).rejects.toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        meta: {
          kind: 'updateAll',
          relation: 'posts',
          problem: 'parent-link-column',
          fields: ['userId'],
        },
      }),
    );
    expect(runtime.executions).toEqual([]);
  });
});
