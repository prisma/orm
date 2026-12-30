import { Collection } from '@internal/sql-orm-client';
import {
  type SqlMiddleware,
  type TransactionContext,
  withTransaction,
} from '@internal/sql-runtime';
import { describe, expect, it } from 'vitest';
import { getTestContext, includeStrategies } from './helpers';
import {
  createReturningUsersCollection,
  createUsersCollection,
  expectPerRelationStatements,
  timeouts,
  withCollectionRuntime,
} from './integration-helpers';
import { seedPosts, seedUsers } from './runtime-helpers';

function recordStatementFinalization(stages: string[]): SqlMiddleware {
  return {
    name: 'statement-finalization-recorder',
    familyId: 'sql',
    async activityFinalized(activity, result) {
      if (activity.kind === 'statement') stages.push(result.outcome);
    },
  };
}

const returnsKey = Symbol('returns');

/** Records the SQL of every statement sent for its statistics. */
function statisticsStatementObserver(name: string, observed: string[]): SqlMiddleware {
  return {
    name,
    familyId: 'sql',
    async activityStarted(activity, ctx) {
      if (activity.kind === 'statement') ctx.state(returnsKey)['returns'] = activity.returns;
    },
    beforeEncode(exec, ctx) {
      if (ctx.state(returnsKey)['returns'] === 'stats') observed.push(exec.sql);
    },
  };
}

function usersIn(tx: TransactionContext) {
  return new Collection({ runtime: tx, context: getTestContext() }, 'User', {
    namespaceId: 'public',
  });
}

describe.each(includeStrategies)('integration/update (%s)', (strategy) => {
  it(
    'updateAndCount() returns matched row count and updates data',
    async () => {
      const observedStatements: string[] = [];
      const observer = statisticsStatementObserver('update-count-observer', observedStatements);
      await withCollectionRuntime(
        async (runtime) => {
          const users = createUsersCollection(runtime, strategy);

          await seedUsers(runtime, [
            { id: 1, name: 'Stale', email: 'a@example.com' },
            { id: 2, name: 'Stale', email: 'b@example.com' },
            { id: 3, name: 'Fresh', email: 'c@example.com' },
          ]);
          observedStatements.length = 0;

          const count = await users.where({ name: 'Stale' }).updateAndCount({ name: 'Updated' });
          expect(count).toBe(2);
          expect(observedStatements).toHaveLength(1);
          expect(observedStatements[0]?.toLowerCase()).toContain('update');

          const rows = await runtime.query<{ id: number; name: string }>(
            'select id, name from users order by id',
          );
          expect(rows).toEqual([
            { id: 1, name: 'Updated' },
            { id: 2, name: 'Updated' },
            { id: 3, name: 'Fresh' },
          ]);
        },
        undefined,
        [],
        [observer],
      );
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'updateFirst() affects only one row even when where() matches several',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);

        await seedUsers(runtime, [
          { id: 1, name: 'Stale', email: 'a@example.com' },
          { id: 2, name: 'Stale', email: 'b@example.com' },
          { id: 3, name: 'Fresh', email: 'c@example.com' },
        ]);

        const returned = await users.where({ name: 'Stale' }).updateFirst({ name: 'Updated' });

        expect(returned).not.toBeNull();
        expect(returned?.name).toBe('Updated');
        expect([1, 2]).toContain(returned?.id);

        const rows = await runtime.query<{ id: number; name: string }>(
          'select id, name from users order by id',
        );
        const updatedRows = rows.filter((row) => row.name === 'Updated');
        const staleRows = rows.filter((row) => row.name === 'Stale');
        expect(updatedRows).toHaveLength(1);
        expect(staleRows).toHaveLength(1);
        expect(rows).toContainEqual({ id: 3, name: 'Fresh' });
        expect(updatedRows[0]?.id).toBe(returned?.id);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'updateAll() returns all updated rows',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);

        await seedUsers(runtime, [
          { id: 1, name: 'Draft', email: 'a@example.com' },
          { id: 2, name: 'Draft', email: 'b@example.com' },
          { id: 3, name: 'Published', email: 'c@example.com' },
        ]);

        const updated = await users.where({ name: 'Draft' }).updateAll({ name: 'Ready' });
        expect(updated).toHaveLength(2);
        expect(updated).toEqual(
          expect.arrayContaining([
            { id: 1, name: 'Ready', email: 'a@example.com', invitedById: null, address: null },
            { id: 2, name: 'Ready', email: 'b@example.com', invitedById: null, address: null },
          ]),
        );

        const rows = await runtime.query<{ id: number; name: string }>(
          'select id, name from users order by id',
        );
        expect(rows).toEqual([
          { id: 1, name: 'Ready' },
          { id: 2, name: 'Ready' },
          { id: 3, name: 'Published' },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'updateAll() with include() returns each updated row keyed to its own relations',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);

        await seedUsers(runtime, [
          { id: 1, name: 'Draft', email: 'a@example.com' },
          { id: 2, name: 'Draft', email: 'b@example.com' },
        ]);
        await seedPosts(runtime, [
          { id: 10, title: 'Post A', userId: 1, views: 100 },
          { id: 11, title: 'Post B', userId: 2, views: 200 },
          { id: 12, title: 'Post C', userId: 2, views: 300 },
        ]);

        runtime.resetExecutions();
        const updated = await users
          .where({ name: 'Draft' })
          .select('name')
          .include('posts', (posts) => posts.orderBy((post) => post.id.asc()))
          .updateAll({ name: 'Ready' });
        expectPerRelationStatements(runtime, strategy, 2);

        // The single read-back keyed by the returned identities buckets
        // each parent's relations back to the right row. Sort by the
        // first post id for a deterministic order, then assert the exact
        // shape: only the selected scalar and the included relations may
        // appear, so a read-back identity column leaking into the public
        // payload would fail here.
        const sorted = [...updated].sort((a, b) => a.posts[0]!.id - b.posts[0]!.id);
        expect(sorted).toEqual([
          {
            name: 'Ready',
            posts: [{ id: 10, title: 'Post A', userId: 1, views: 100, embedding: null }],
          },
          {
            name: 'Ready',
            posts: [
              { id: 11, title: 'Post B', userId: 2, views: 200, embedding: null },
              { id: 12, title: 'Post C', userId: 2, views: 300, embedding: null },
            ],
          },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'updateFirst() with include() and select() keeps selected scalars and relation rows',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);

        await seedUsers(runtime, [{ id: 1, name: 'Alice', email: 'alice@example.com' }]);
        await seedPosts(runtime, [
          { id: 10, title: 'Post A', userId: 1, views: 100 },
          { id: 11, title: 'Post B', userId: 1, views: 200 },
        ]);

        runtime.resetExecutions();
        const updated = await users
          .where({ id: 1 })
          .select('name')
          .include('posts', (posts) => posts.orderBy((post) => post.id.asc()))
          .updateFirst({ name: 'Alice Updated' });
        expectPerRelationStatements(runtime, strategy, 2);

        expect(updated).toEqual({
          name: 'Alice Updated',
          posts: [
            { id: 10, title: 'Post A', userId: 1, views: 100, embedding: null },
            { id: 11, title: 'Post B', userId: 1, views: 200, embedding: null },
          ],
        });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'updateFirst() finalizes its UPDATE committed once, after its transaction commits',
    async () => {
      const events: Array<{ readonly hook: string; readonly sql: string; readonly scope: string }> =
        [];
      const sqlKey = Symbol('sql');
      const sqlOf = (ctx: { state(key: symbol): Record<string | symbol, unknown> }): string => {
        const sql = ctx.state(sqlKey)['sql'];
        return typeof sql === 'string' ? sql : '';
      };
      const observer: SqlMiddleware = {
        name: 'statement-finalization-observer',
        familyId: 'sql',
        beforeEncode(exec, ctx) {
          ctx.state(sqlKey)['sql'] = exec.sql;
        },
        async activityEnded(activity, _result, ctx) {
          if (activity.kind !== 'statement') return;
          events.push({ hook: 'ended', sql: sqlOf(ctx), scope: ctx.scope });
        },
        async activityFinalized(activity, result, ctx) {
          if (activity.kind !== 'statement') return;
          events.push({ hook: `finalized:${result.outcome}`, sql: sqlOf(ctx), scope: ctx.scope });
        },
      };
      await withCollectionRuntime(
        async (runtime) => {
          const users = createReturningUsersCollection(runtime, strategy);
          await seedUsers(runtime, [{ id: 1, name: 'Stale', email: 'a@example.com' }]);
          events.length = 0;

          await users.where({ name: 'Stale' }).updateFirst({ name: 'Updated' });

          const updateEvents = events.filter((event) =>
            event.sql.toLowerCase().startsWith('update'),
          );
          expect(updateEvents.map(({ hook, scope }) => ({ hook, scope }))).toEqual([
            { hook: 'ended', scope: 'transaction' },
            { hook: 'finalized:committed', scope: 'transaction' },
          ]);
          expect(events.map((event) => event.hook)).toEqual([
            'ended',
            'ended',
            'finalized:committed',
            'finalized:committed',
          ]);
        },
        undefined,
        [],
        [observer],
      );
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'a statement that fails inside a transaction, caught by the callback, makes the commit reject and report unknown',
    async () => {
      const stages: string[] = [];
      await withCollectionRuntime(
        async (runtime) => {
          await seedUsers(runtime, [{ id: 1, name: 'Stale', email: 'a@example.com' }]);

          const run = withTransaction(runtime, async (tx) => {
            const users = usersIn(tx);
            await users.where({ id: 1 }).updateAndCount({ name: 'Updated' });
            await expect(
              users.createAndCount([{ id: 1, name: 'Duplicate', email: 'b@example.com' }]),
            ).rejects.toThrow(/duplicate key value violates unique constraint/);
          });

          await expect(run).rejects.toMatchObject({
            code: 'RUNTIME.TRANSACTION_COMMIT_FAILED',
            cause: { code: 'DRIVER.TRANSACTION_ROLLED_BACK', cause: { sqlState: '23505' } },
          });
          const rows = await runtime.query('select name from users where id = 1');
          expect({ stages, rows }).toEqual({
            stages: ['unknown', 'unknown'],
            rows: [{ name: 'Stale' }],
          });
        },
        undefined,
        [],
        [recordStatementFinalization(stages)],
      );
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'the runtime does not count a row stream the caller stopped inside a transaction as a failed query, so the commit reports committed',
    async () => {
      const stages: string[] = [];
      await withCollectionRuntime(
        async (runtime) => {
          await seedUsers(runtime, [
            { id: 1, name: 'Stale', email: 'a@example.com' },
            { id: 2, name: 'Stale', email: 'b@example.com' },
          ]);

          await withTransaction(runtime, async (tx) => {
            const users = usersIn(tx);
            for await (const _user of users.all()) {
              break;
            }
            await users.where({ id: 1 }).updateAndCount({ name: 'Updated' });
          });

          const rows = await runtime.query('select name from users where id = 1');
          expect({ stages, rows }).toEqual({
            stages: ['committed', 'committed'],
            rows: [{ name: 'Updated' }],
          });
        },
        undefined,
        [],
        [recordStatementFinalization(stages)],
      );
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'updateAll({}) reads the matching rows and updateAndCount({}) changes none',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        const users = createReturningUsersCollection(runtime, strategy);
        await seedUsers(runtime, [{ id: 1, name: 'Alice', email: 'alice@example.com' }]);

        runtime.resetExecutions();
        const updated = await users.where({ id: 1 }).select('id', 'name', 'email').updateAll({});
        const count = await users.where({ id: 1 }).updateAndCount({});

        expect(updated).toEqual([{ id: 1, name: 'Alice', email: 'alice@example.com' }]);
        expect(count).toBe(0);
        expect(runtime.executions).toHaveLength(1);
      });
    },
    timeouts.spinUpPpgDev,
  );
});
