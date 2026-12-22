import { describe, expect, it } from 'vitest';
import {
  createReturningPostsCollection,
  createReturningUsersCollection,
  timeouts,
  withCollectionRuntime,
} from './integration-helpers';
import { seedPosts, seedUsers } from './runtime-helpers';

const literal = (value: unknown) => ({ kind: 'literal', value });
const set =
  'UPDATE "public"."posts" SET "title" = $1, "user_id" = "posts"."views", "views" = "posts"."views" + 1 WHERE "posts"."user_id" = $2';

describe('integration/updateAll and updateAndCount with a callback', () => {
  it(
    'set a plain value, a column and raw SQL in one UPDATE',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        await seedPosts(runtime, [
          { id: 1, title: 'A', userId: 1, views: 10 },
          { id: 2, title: 'B', userId: 2, views: 20 },
        ]);
        runtime.resetExecutions();
        const posts = createReturningPostsCollection(runtime);
        const updated = await posts
          .where({ userId: 1 })
          .select('id', 'title', 'userId', 'views')
          .updateAll((p, { fns }) => ({
            title: 'Edited',
            userId: p.views,
            views: fns.raw`${p.views} + 1`.returns('pg/int4@1'),
          }));
        const count = await posts.where({ userId: 2 }).updateAndCount((p, { fns }) => ({
          title: 'Edited',
          userId: p.views,
          views: fns.raw`${p.views} + 1`.returns('pg/int4@1'),
        }));

        expect({
          updated,
          count,
          sent: runtime.executions.map(({ sql, params }) => ({ sql, params })),
          stored: await runtime.query('select id, title, user_id, views from posts order by id'),
        }).toEqual({
          updated: [{ id: 1, title: 'Edited', userId: 10, views: 11 }],
          count: 1,
          sent: [
            {
              sql: `${set} RETURNING "posts"."id", "posts"."title", "posts"."user_id", "posts"."views"`,
              params: [literal('Edited'), literal(1)],
            },
            { sql: set, params: [literal('Edited'), literal(2)] },
          ],
          stored: [
            { id: 1, title: 'Edited', user_id: 10, views: 11 },
            { id: 2, title: 'Edited', user_id: 20, views: 21 },
          ],
        });
      });
    },
    timeouts.spinUpPpgDev,
  );
});

const findUser =
  'SELECT "users"."id" AS "id", "users"."name" AS "name" FROM "public"."users" WHERE "users"."id" = $1';
const nestedSet =
  'UPDATE "public"."posts" SET "title" = $1, "views" = "posts"."id", "id" = "posts"."id" + 100';

describe("integration/a relation's updateAll and updateFirst with a callback", () => {
  it(
    'set a plain value, a column and raw SQL in one UPDATE of the related rows',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        await seedUsers(runtime, [
          { id: 1, name: 'Ada', email: 'ada@example.com' },
          { id: 2, name: 'Grace', email: 'grace@example.com' },
        ]);
        await seedPosts(runtime, [
          { id: 10, title: 'A', userId: 1, views: 1 },
          { id: 11, title: 'B', userId: 1, views: 2 },
          { id: 20, title: 'C', userId: 2, views: 1 },
        ]);
        runtime.resetExecutions();
        const users = createReturningUsersCollection(runtime).select('id', 'name');
        const updatedAll = await users.where({ id: 1 }).updateFirst({
          posts: (posts) =>
            posts.where({ views: 1 }).updateAll((post, { fns }) => ({
              title: 'Edited',
              views: post.id,
              id: fns.raw`${post.id} + 100`.returns('pg/int4@1'),
            })),
        });
        const updated = await users.where({ id: 1 }).updateFirst({
          posts: (posts) =>
            posts.where({ id: 11 }).updateFirst((post, { fns }) => ({
              title: 'Edited',
              views: post.id,
              id: fns.raw`${post.id} + 100`.returns('pg/int4@1'),
            })),
        });

        expect({
          updatedAll,
          updated,
          sent: runtime.executions.map(({ sql, params }) => ({ sql, params })),
          stored: await runtime.query('select id, title, user_id, views from posts order by id'),
        }).toEqual({
          updatedAll: { id: 1, name: 'Ada' },
          updated: { id: 1, name: 'Ada' },
          sent: [
            { sql: findUser, params: [literal(1)] },
            {
              sql: `${nestedSet} WHERE ("posts"."views" = $2 AND "posts"."user_id" = $3)`,
              params: [literal('Edited'), literal(1), literal(1)],
            },
            { sql: findUser, params: [literal(1)] },
            {
              sql: 'SELECT "posts"."id" AS "id" FROM "public"."posts" WHERE ("posts"."id" = $1 AND "posts"."user_id" = $2) LIMIT 1',
              params: [literal(11), literal(1)],
            },
            {
              sql: `${nestedSet} WHERE ("posts"."id" = $2 AND "posts"."id" = $3 AND "posts"."user_id" = $4)`,
              params: [literal('Edited'), literal(11), literal(11), literal(1)],
            },
          ],
          stored: [
            { id: 20, title: 'C', user_id: 2, views: 1 },
            { id: 110, title: 'Edited', user_id: 1, views: 10 },
            { id: 111, title: 'Edited', user_id: 1, views: 11 },
          ],
        });
      });
    },
    timeouts.spinUpPpgDev,
  );
});

describe('integration/updateFirst with a callback', () => {
  it(
    'sets a plain value, a column and raw SQL in one UPDATE and returns the row',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        await seedPosts(runtime, [
          { id: 1, title: 'A', userId: 1, views: 10 },
          { id: 2, title: 'B', userId: 2, views: 20 },
        ]);
        runtime.resetExecutions();
        const updated = await createReturningPostsCollection(runtime)
          .where({ id: 1 })
          .select('id', 'title', 'userId', 'views')
          .updateFirst((p, { fns }) => ({
            title: 'Edited',
            userId: p.views,
            views: fns.raw`${p.views} + 1`.returns('pg/int4@1'),
          }));

        expect({
          updated,
          sent: runtime.executions.map(({ sql, params }) => ({ sql, params })),
          stored: await runtime.query('select id, title, user_id, views from posts order by id'),
        }).toEqual({
          updated: { id: 1, title: 'Edited', userId: 10, views: 11 },
          sent: [
            {
              sql: 'UPDATE "public"."posts" SET "title" = $1, "user_id" = "posts"."views", "views" = "posts"."views" + 1 WHERE "posts"."id" = $2 RETURNING "posts"."id", "posts"."title", "posts"."user_id", "posts"."views"',
              params: [literal('Edited'), literal(1)],
            },
          ],
          stored: [
            { id: 1, title: 'Edited', user_id: 10, views: 11 },
            { id: 2, title: 'B', user_id: 2, views: 20 },
          ],
        });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'runs a relation callback beside an expression',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        await seedUsers(runtime, [{ id: 1, name: 'Ada', email: 'ada@example.com' }]);
        runtime.resetExecutions();
        const updated = await createReturningUsersCollection(runtime)
          .where({ id: 1 })
          .select('id', 'name', 'email')
          .updateFirst((u) => ({
            name: u.email,
            posts: (posts) => posts.create([{ id: 10, title: 'First', views: 0 }]),
          }));

        expect({
          updated,
          sent: runtime.executions.map(({ sql, params }) => ({ sql, params })),
          users: await runtime.query('select id, name, email from users'),
          posts: await runtime.query('select id, title, user_id, views from posts'),
        }).toEqual({
          updated: { id: 1, name: 'ada@example.com', email: 'ada@example.com' },
          sent: [
            {
              sql: 'UPDATE "public"."users" SET "name" = "users"."email" WHERE "users"."id" = $1 RETURNING "users"."id", "users"."name", "users"."email"',
              params: [literal(1)],
            },
            {
              sql: 'INSERT INTO "public"."posts" ("id", "title", "views", "user_id") VALUES ($1, $2, $3, $4)',
              params: [literal(10), literal('First'), literal(0), literal(1)],
            },
          ],
          users: [{ id: 1, name: 'ada@example.com', email: 'ada@example.com' }],
          posts: [{ id: 10, title: 'First', user_id: 1, views: 0 }],
        });
      });
    },
    timeouts.spinUpPpgDev,
  );
});
