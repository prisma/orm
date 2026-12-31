import { int4Column, textColumn } from '@internal/adapter-postgres/column-types';
import { createPostgresAdapter } from '@internal/adapter-postgres/test';
import {
  AndExpr,
  type AnyExpression,
  type AnyQueryAst,
  BinaryExpr,
  ColumnRef,
  FunctionCallExpr,
  LiteralExpr,
  OperationExpr,
  ParamRef,
  RawExpr,
  type SelectAst,
  SubqueryExpr,
} from '@internal/sql-relational-core/ast';
import type { SqlQueryPlan } from '@internal/sql-relational-core/plan';
import { describe, expect, it } from 'vitest';
import type { PostgresContract } from '../../../3-targets/postgres/2-adapter/src/core/types';
import { Collection } from '../src/collection';
import { readCountsOnce } from '../src/order-by-count';
import { defineContract, field, model, rel } from './contract-builder';
import {
  buildTestContextFromContract,
  createMockRuntime,
  type MockRuntime,
  statedCapabilities,
} from './helpers';

const int = int4Column;
const string = textColumn;

const UserBase = model('User', {
  fields: {
    id: field.column(int).id(),
    name: field.column(string),
    email: field.column(string).unique(),
    invitedById: field.column(int).optional().column('invited_by_id'),
  },
});
const ownedBy = <Name extends string>(name: Name, table: string, index: boolean) =>
  model(name, {
    fields: {
      id: field.column(int).id(),
      userId: field.column(int).column('user_id'),
      views: field.column(int),
    },
    relations: {
      user: rel.belongsTo(UserBase, { from: 'userId', to: 'id' }).sql({ fk: { index } }),
    },
  }).sql({ table });
const Post = ownedBy('Post', 'posts', false);
const Note = ownedBy('Note', 'notes', true);
const Visit = model('Visit', {
  fields: { userId: field.column(int).column('user_id'), day: field.column(int) },
})
  .attributes(({ fields, constraints }) => ({ id: constraints.id([fields.userId, fields.day]) }))
  .sql({ table: 'visits' });
const Badge = model('Badge', {
  fields: {
    id: field.column(int).id(),
    userId: field.column(int).column('user_id'),
    kind: field.column(int),
  },
})
  .attributes(({ fields, constraints }) => ({
    uniques: [constraints.unique([fields.userId, fields.kind])],
  }))
  .sql({ table: 'badges' });
const Tag = model('Tag', {
  fields: { id: field.column(int).id(), name: field.column(string) },
}).sql({ table: 'tags' });
const UserTag = model('UserTag', {
  fields: {
    id: field.column(int).id(),
    userId: field.column(int).column('user_id'),
    tagId: field.column(int).column('tag_id'),
  },
}).sql({ table: 'user_tags' });
const User = UserBase.relations({
  posts: rel.hasMany(() => Post, { by: 'userId' }),
  notes: rel.hasMany(() => Note, { by: 'userId' }),
  visits: rel.hasMany(() => Visit, { by: 'userId' }),
  badges: rel.hasMany(() => Badge, { by: 'userId' }),
  invitedUsers: rel.hasMany(() => UserBase, { by: 'invitedById' }),
  tags: rel.manyToMany(() => Tag, { through: () => UserTag, from: 'userId', to: 'tagId' }),
}).sql({ table: 'users' });

const contract = defineContract({
  requiredCapabilities: statedCapabilities.returning,
  models: { User, Post, Note, Visit, Badge, Tag, UserTag },
});
const context = buildTestContextFromContract(contract);
const adapter = createPostgresAdapter();

function sqlOf(ast: AnyQueryAst): string {
  return adapter.lower(ast, { contract: contract as unknown as PostgresContract, params: [] }).sql;
}

function usersOn(runtime: MockRuntime) {
  return new Collection({ runtime, context }, 'User', { namespaceId: 'public' });
}

type Users = ReturnType<typeof usersOn>;

async function planOf(query: (users: Users) => { all(): PromiseLike<unknown> }) {
  const runtime = createMockRuntime();
  await query(usersOn(runtime)).all();
  return runtime.executions[0]!.plan as SqlQueryPlan;
}

function faster({ ast, fasterAst }: SqlQueryPlan): AnyQueryAst {
  return fasterAst === undefined ? ast : fasterAst(ast);
}

const byPosts = (query: Users) =>
  query.select('id').orderBy([(u) => u.posts.count().desc(), (u) => u.id.asc()]);

describe('an order by a count of rows that no index finds', () => {
  it('counts the rows of all keys together and leaves the tree of the plan as it is', async () => {
    const plan = await planOf((query) => byPosts(query).limit(10));

    expect(sqlOf(plan.ast)).toMatchInlineSnapshot(
      `"SELECT "users"."id" AS "id" FROM "public"."users" ORDER BY (SELECT COUNT(*) AS "count" FROM "public"."posts" WHERE "posts"."user_id" = "users"."id") DESC, "users"."id" ASC LIMIT 10"`,
    );
    expect(sqlOf(faster(plan))).toMatchInlineSnapshot(
      `"WITH "__prisma_counts_0" AS MATERIALIZED (SELECT "posts"."user_id" AS "__prisma_key_0", COUNT(*) AS "__prisma_count" FROM "public"."posts" GROUP BY "posts"."user_id") SELECT "users"."id" AS "id" FROM "public"."users" LEFT JOIN "__prisma_counts_0" ON "__prisma_counts_0"."__prisma_key_0" = "users"."id" ORDER BY CASE WHEN "__prisma_counts_0"."__prisma_count" IS NULL THEN 0 ELSE "__prisma_counts_0"."__prisma_count" END DESC, "users"."id" ASC LIMIT 10"`,
    );
  });

  it('counts only for the rows that the filter keeps', async () => {
    const plan = await planOf((query) => byPosts(query.where((u) => u.name.like('A%'))));

    expect(sqlOf(faster(plan))).toMatchInlineSnapshot(
      `"WITH "__prisma_counts_0" AS MATERIALIZED (SELECT "posts"."user_id" AS "__prisma_key_0", COUNT(*) AS "__prisma_count" FROM "public"."posts" WHERE "posts"."user_id" IN (SELECT "users"."id" AS "__prisma_key_0" FROM "public"."users" WHERE "users"."name" LIKE $1) GROUP BY "posts"."user_id") SELECT "users"."id" AS "id" FROM "public"."users" LEFT JOIN "__prisma_counts_0" ON "__prisma_counts_0"."__prisma_key_0" = "users"."id" WHERE "users"."name" LIKE $1 ORDER BY CASE WHEN "__prisma_counts_0"."__prisma_count" IS NULL THEN 0 ELSE "__prisma_counts_0"."__prisma_count" END DESC, "users"."id" ASC"`,
    );
  });

  it('keeps the condition of the count, null placement and the other orders', async () => {
    const plan = await planOf((query) =>
      query
        .select('id')
        .orderBy([
          (u) => u.name.asc(),
          (u) => u.posts.count((post) => post.views.gt(50)).desc({ nulls: 'last' }),
          (u) => u.invitedUsers.count().asc(),
        ]),
    );

    expect(sqlOf(faster(plan))).toMatchInlineSnapshot(
      `"WITH "__prisma_counts_0" AS MATERIALIZED (SELECT "posts"."user_id" AS "__prisma_key_0", COUNT(*) AS "__prisma_count" FROM "public"."posts" WHERE "posts"."views" > $1 GROUP BY "posts"."user_id"), "__prisma_counts_1" AS MATERIALIZED (SELECT "users_2"."invited_by_id" AS "__prisma_key_0", COUNT(*) AS "__prisma_count" FROM "public"."users" AS "users_2" GROUP BY "users_2"."invited_by_id") SELECT "users"."id" AS "id" FROM "public"."users" LEFT JOIN "__prisma_counts_0" ON "__prisma_counts_0"."__prisma_key_0" = "users"."id" LEFT JOIN "__prisma_counts_1" ON "__prisma_counts_1"."__prisma_key_0" = "users"."id" ORDER BY "users"."name" ASC, CASE WHEN "__prisma_counts_0"."__prisma_count" IS NULL THEN 0 ELSE "__prisma_counts_0"."__prisma_count" END DESC NULLS LAST, CASE WHEN "__prisma_counts_1"."__prisma_count" IS NULL THEN 0 ELSE "__prisma_counts_1"."__prisma_count" END ASC"`,
    );
  });
});

describe('an order by a count of a many-to-many relation', () => {
  it('counts the rows of the join table by its own key', async () => {
    const plan = await planOf((query) =>
      query.select('id').orderBy((u) => u.tags.count((tag) => tag.name.eq('a')).desc()),
    );

    expect(sqlOf(faster(plan))).toMatchInlineSnapshot(
      `"WITH "__prisma_counts_0" AS MATERIALIZED (SELECT "user_tags"."user_id" AS "__prisma_key_0", COUNT(*) AS "__prisma_count" FROM "public"."tags" INNER JOIN "public"."user_tags" ON "user_tags"."tag_id" = "tags"."id" WHERE "tags"."name" = $1 GROUP BY "user_tags"."user_id") SELECT "users"."id" AS "id" FROM "public"."users" LEFT JOIN "__prisma_counts_0" ON "__prisma_counts_0"."__prisma_key_0" = "users"."id" ORDER BY CASE WHEN "__prisma_counts_0"."__prisma_count" IS NULL THEN 0 ELSE "__prisma_counts_0"."__prisma_count" END DESC"`,
    );
  });
});

describe('an order by a count keeps its subquery', () => {
  const unchanged = (ast: AnyQueryAst) => expect(readCountsOnce(context, ast)).toBe(ast);

  it('where an index, primary key or unique constraint of the contract begins with the key', async () => {
    const plans = [
      await planOf((query) => query.orderBy((u) => u.notes.count().desc())),
      await planOf((query) => query.orderBy((u) => u.visits.count().desc())),
      await planOf((query) => query.orderBy((u) => u.badges.count().desc())),
    ];

    for (const plan of plans) {
      expect(plan.fasterAst).toBeDefined();
      unchanged(plan.ast);
    }
  });

  it('where the database indexes every foreign key', async () => {
    const { ast } = await planOf(byPosts);

    expect(readCountsOnce(context, ast)).not.toBe(ast);
    expect(readCountsOnce({ ...context, foreignKeysAreIndexed: true }, ast)).toBe(ast);
  });

  it('where the filter names one row by a unique key', async () => {
    unchanged((await planOf((query) => byPosts(query.where({ id: 1 })))).ast);
    unchanged((await planOf((query) => byPosts(query.where({ email: 'a' })))).ast);
  });

  it('under a lock, distinct and distinctOn', async () => {
    unchanged((await planOf((query) => byPosts(query).forUpdate())).ast);
    unchanged(
      (
        await planOf((query) =>
          query.orderBy([(u) => u.name.asc(), (u) => u.posts.count().asc()]).distinctOn('name'),
        )
      ).ast,
    );
  });

  const text = { codecId: 'pg/text@1', nullable: false } as const;
  const name = ColumnRef.of('users', 'name');
  const filters: Record<string, AnyExpression> = {
    'raw SQL': new RawExpr({ parts: ['random() < 0.5'], returns: text }),
    'an operation': new OperationExpr({
      method: 'ilike',
      self: name,
      args: [ParamRef.of('a%', { codec: { codecId: 'pg/text@1' } })],
      returns: text,
      lowering: { targetFamily: 'sql', template: '{{self}} ILIKE {{arg0}}' },
    }),
    'a function call': BinaryExpr.eq(name, FunctionCallExpr.of('random', [])),
  };

  it.each(Object.keys(filters))(
    'where the filter holds %s, which may keep other rows when it runs again',
    async (kind) => {
      const { ast } = await planOf(byPosts);
      const filter = filters[kind]!;
      const select = ast as SelectAst;

      expect(
        readCountsOnce(context, select.withWhere(BinaryExpr.eq(name, LiteralExpr.of('a')))),
      ).not.toBe(select);
      unchanged(select.withWhere(filter));
      unchanged(select.withWhere(AndExpr.of([BinaryExpr.eq(name, LiteralExpr.of('a')), filter])));
    },
  );

  it('where the condition of the count holds raw SQL, which may read the outer row', async () => {
    const { ast } = await planOf(byPosts);
    const select = ast as SelectAst;
    const raw = new RawExpr({ parts: ['users.id > 1'], returns: text });
    unchanged(
      select.withOrderBy(
        select.orderBy!.map((item) =>
          item.expr.kind === 'subquery'
            ? item.withExpr(
                SubqueryExpr.of(
                  item.expr.query.withWhere(AndExpr.of([item.expr.query.where!, raw])),
                ),
              )
            : item,
        ),
      ),
    );
  });
});

describe('a plan that orders by no subquery', () => {
  it('carries no other tree', async () => {
    const plan = await planOf((query) => query.orderBy((u) => u.id.asc()));

    expect(plan.fasterAst).toBeUndefined();
  });
});
