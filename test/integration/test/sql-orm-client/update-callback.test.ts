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
  'UPDATE "public"."posts" SET "title" = $1, "user_id" = "posts"."views", "views" = ("posts"."views" + 1) WHERE ("posts"."user_id" = $2)';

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
              sql: 'UPDATE "public"."posts" SET "title" = $1, "user_id" = "posts"."views", "views" = ("posts"."views" + 1) WHERE ("posts"."id" = $2) RETURNING "posts"."id", "posts"."title", "posts"."user_id", "posts"."views"',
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
              sql: 'UPDATE "public"."users" SET "name" = "users"."email" WHERE ("users"."id" = $1) RETURNING "users"."id", "users"."name", "users"."email"',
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
