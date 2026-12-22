import postgresAdapter from '@internal/adapter-postgres/runtime';
import { Collection } from '@internal/sql-orm-client';
import { createExecutionContext, createSqlExecutionStack } from '@internal/sql-runtime';
import postgresTarget, { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { describe, expect, it } from 'vitest';
import type { Contract as DefaultsContract } from './fixtures/polymorphism-update-defaults/generated/contract';
import defaultsContractJson from './fixtures/polymorphism-update-defaults/generated/contract.json' with {
  type: 'json',
};
import { getPolyTestContext } from './helpers';
import { timeouts, withCollectionRuntime, withPushedContractRuntime } from './integration-helpers';
import type { PgIntegrationRuntime } from './runtime-helpers';

const polyContext = getPolyTestContext();

function regularsOf(runtime: PgIntegrationRuntime) {
  return new Collection({ runtime, context: polyContext }, 'User', {
    namespaceId: 'public',
  })
    .variant('regular')
    .select('id', 'name', 'kind');
}

async function withUsers(fn: (runtime: PgIntegrationRuntime) => Promise<void>): Promise<void> {
  await withCollectionRuntime(async (runtime) => {
    await runtime.query('drop table if exists users');
    await runtime.query(`
      create table users (
        id integer primary key,
        name text not null,
        email text not null,
        kind text not null,
        role text,
        plan text,
        account_id integer
      )
    `);
    await runtime.query(
      "insert into users (id, name, email, kind, role) values (1, 'Ada', 'ada@example.com', 'admin', 'owner')",
    );
    await fn(runtime);
  }, polyContext.contract);
}

describe('integration/polymorphism-variant-upsert', () => {
  it(
    'upsert on a variant is refused when a row of another variant holds its key, and leaves that row unchanged',
    async () => {
      await withUsers(async (runtime) => {
        await expect(
          regularsOf(runtime).upsert({
            create: { id: 1, name: 'Bob', email: 'bob@example.com', plan: 'free' },
            update: { name: 'Bob' },
            conflictOn: ['id'],
          }),
        ).rejects.toMatchObject({
          code: 'ORM.VARIANT_KEY_CONFLICT',
          meta: { method: 'upsert()', model: 'User', variant: 'regular' },
        });
        expect(await runtime.query('select id, name, kind, role, plan from users')).toEqual([
          { id: 1, name: 'Ada', kind: 'admin', role: 'owner', plan: null },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'upsert on a variant with where() is refused the same way when a row of another variant holds its key',
    async () => {
      await withUsers(async (runtime) => {
        await expect(
          regularsOf(runtime)
            .where((user) => user.name.eq('Ada'))
            .upsert({
              create: { id: 1, name: 'Ada', email: 'ada@example.com', plan: 'free' },
              update: { email: 'ada@example.org' },
              conflictOn: ['id'],
            }),
        ).rejects.toMatchObject({
          code: 'ORM.VARIANT_KEY_CONFLICT',
          meta: { method: 'upsert()', model: 'User', variant: 'regular' },
        });
        expect(await runtime.query('select id, email, kind from users')).toEqual([
          { id: 1, email: 'ada@example.com', kind: 'admin' },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'upsert on a variant creates the row when no row holds the key, and updates a row of the variant that does',
    async () => {
      await withUsers(async (runtime) => {
        const upsert = (name: string) =>
          regularsOf(runtime).upsert({
            create: { id: 2, name, email: 'bob@example.com', plan: 'free' },
            update: { name },
            conflictOn: ['id'],
          });

        expect({
          created: await upsert('Bob'),
          updated: await upsert('Robert'),
          stored: await runtime.query('select id, name, kind, plan from users where id = 2'),
        }).toEqual({
          created: { id: 2, name: 'Bob', kind: 'regular' },
          updated: { id: 2, name: 'Robert', kind: 'regular' },
          stored: [{ id: 2, name: 'Robert', kind: 'regular', plan: 'free' }],
        });
      });
    },
    timeouts.spinUpPpgDev,
  );
});

const defaultsContract = new PostgresContractSerializer().deserializeContract<DefaultsContract>(
  defaultsContractJson,
);
const defaultsContext = createExecutionContext({
  contract: defaultsContract,
  stack: createSqlExecutionStack({ target: postgresTarget, adapter: postgresAdapter }),
});

const old = '2020-01-01T00:00:00Z';

/** Features whose two tables both have a column `title` and an update default. */
function featuresOf(runtime: PgIntegrationRuntime) {
  return new Collection({ runtime, context: defaultsContext }, 'Task', {
    namespaceId: 'public',
  }).variant('feature');
}

async function withFeatures(fn: (runtime: PgIntegrationRuntime) => Promise<void>): Promise<void> {
  await withPushedContractRuntime(defaultsContract, async (runtime) => {
    await runtime.query("insert into people (id, name) values (1, 'Ada')");
    await runtime.query(`
      insert into tasks (id, title, type, updated_at) values
        (1, 'Crash', 'bug', '${old}'), (2, 'Dark mode', 'feature', '${old}')
    `);
    await runtime.query(`
      insert into features (id, priority, estimate, title, updated_at)
      values (2, 1, 5, 'ui', '${old}')
    `);
    await fn(runtime);
  });
}

async function storedRows(runtime: PgIntegrationRuntime) {
  return {
    tasks: await runtime.query(
      `select id, title, type, updated_at > '${old}' as moved from tasks order by id`,
    ),
    features: await runtime.query(
      `select id, priority, estimate, title, updated_at > '${old}' as moved from features order by id`,
    ),
  };
}

const crash = { id: 1, title: 'Crash', type: 'bug', moved: false };
const darkMode = { id: 2, title: 'Dark mode', type: 'feature', moved: false };
const darkModeFeature = { id: 2, priority: 1, estimate: 5, title: 'ui', moved: false };
const unchanged = { tasks: [crash, darkMode], features: [darkModeFeature] };

const exportFeature = { title: 'Export', priority: 3, estimate: 8, label: 'io' };

describe('integration/polymorphism-variant-upsert on a variant with its own table', () => {
  it(
    'updates an existing row in both tables, and returns the full row',
    async () => {
      await withFeatures(async (runtime) => {
        const updated = await featuresOf(runtime).upsert({
          create: { id: 2, ...exportFeature },
          update: { title: 'Dark theme', priority: 9 },
        });
        expect({ updated, stored: await storedRows(runtime) }).toEqual({
          updated: {
            id: 2,
            title: 'Dark theme',
            type: 'feature',
            ownerId: null,
            updatedAt: expect.anything(),
            priority: 9,
            estimate: 5,
            label: 'ui',
            featureStamp: expect.anything(),
            assigneeId: null,
          },
          stored: {
            tasks: [crash, { ...darkMode, title: 'Dark theme', moved: true }],
            features: [{ ...darkModeFeature, priority: 9, moved: true }],
          },
        });
        expect(updated.featureStamp).toEqual(updated.updatedAt);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'creates a new row in both tables, with each table given its own values',
    async () => {
      await withFeatures(async (runtime) => {
        const created = await featuresOf(runtime)
          .select('id', 'type', 'title', 'label', 'priority')
          .upsert({ create: { id: 3, ...exportFeature }, update: { priority: 9 } });
        expect({ created, stored: await storedRows(runtime) }).toEqual({
          created: { id: 3, type: 'feature', title: 'Export', label: 'io', priority: 3 },
          stored: {
            tasks: [crash, darkMode, { id: 3, title: 'Export', type: 'feature', moved: true }],
            features: [
              darkModeFeature,
              { id: 3, priority: 3, estimate: 8, title: 'io', moved: true },
            ],
          },
        });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'with nothing to update, returns the existing row with its included relations and changes no value',
    async () => {
      await withFeatures(async (runtime) => {
        await runtime.query('update features set assignee_id = 1');
        await runtime.query("insert into task_comments (id, body, task_id) values (9, 'nice', 2)");
        const row = await featuresOf(runtime)
          .select('id', 'priority')
          .include('assignee')
          .include('comments', (comments) => comments.select('id'))
          .upsert({ create: { id: 2, ...exportFeature }, update: {} });
        expect({ row, stored: await storedRows(runtime) }).toEqual({
          row: {
            id: 2,
            priority: 1,
            assignee: { id: 1, name: 'Ada' },
            comments: [{ id: 9 }],
          },
          stored: unchanged,
        });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'refuses a key a row of another variant holds, with and without where(), and writes nothing',
    async () => {
      await withFeatures(async (runtime) => {
        const features = featuresOf(runtime);
        const input = { create: { id: 1, ...exportFeature }, update: { title: 'Export' } };
        const refusal = {
          code: 'ORM.VARIANT_KEY_CONFLICT',
          meta: { method: 'upsert()', model: 'Task', variant: 'feature' },
        };
        await expect(features.upsert(input)).rejects.toMatchObject(refusal);
        await expect(
          features.where((feature) => feature.priority.gt(0)).upsert(input),
        ).rejects.toMatchObject(refusal);
        expect(await storedRows(runtime)).toEqual(unchanged);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    "with where() on the variant's own field, writes rows inside the filter only",
    async () => {
      await withFeatures(async (runtime) => {
        const urgent = featuresOf(runtime)
          .where((feature) => feature.priority.lt(3))
          .select('id', 'priority');
        const outside = { code: 'ORM.ARGUMENT_INVALID' };
        await expect(
          urgent.upsert({ create: { id: 2, ...exportFeature }, update: { priority: 7 } }),
        ).rejects.toMatchObject(outside);
        await expect(
          urgent.upsert({ create: { id: 3, ...exportFeature }, update: {} }),
        ).rejects.toMatchObject(outside);
        expect(await storedRows(runtime)).toEqual(unchanged);

        expect({
          updated: await urgent.upsert({
            create: { id: 2, ...exportFeature },
            update: { priority: 2 },
          }),
          created: await urgent.upsert({
            create: { id: 3, ...exportFeature, priority: 1 },
            update: {},
          }),
        }).toEqual({ updated: { id: 2, priority: 2 }, created: { id: 3, priority: 1 } });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'rolls the base row back when the write of the variant row fails',
    async () => {
      await withFeatures(async (runtime) => {
        await runtime.query('alter table features add constraint low check (priority < 100)');
        const features = featuresOf(runtime);
        const failed = { sqlState: '23514', table: 'features' };
        await expect(
          features.upsert({
            create: { id: 2, ...exportFeature },
            update: { title: 'Dark theme', priority: 100 },
          }),
        ).rejects.toMatchObject(failed);
        await expect(
          features.upsert({ create: { id: 3, ...exportFeature, priority: 100 }, update: {} }),
        ).rejects.toMatchObject(failed);
        expect(await storedRows(runtime)).toEqual(unchanged);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'gives a base row whose variant row is missing one from the create values, and refuses that row after where()',
    async () => {
      await withFeatures(async (runtime) => {
        await runtime.query('delete from features');
        await expect(
          featuresOf(runtime)
            .where({ title: 'Dark mode' })
            .upsert({ create: { id: 2, ...exportFeature }, update: { priority: 9 } }),
        ).rejects.toMatchObject({
          code: 'ORM.ARGUMENT_INVALID',
          meta: { problem: 'existing-row-outside-filter' },
        });
        expect(await storedRows(runtime)).toEqual({ tasks: [crash, darkMode], features: [] });

        await featuresOf(runtime).upsert({
          create: { id: 2, ...exportFeature },
          update: { title: 'Dark theme', priority: 9 },
        });
        expect(await storedRows(runtime)).toEqual({
          tasks: [crash, { ...darkMode, title: 'Dark theme', moved: true }],
          features: [{ id: 2, priority: 3, estimate: 8, title: 'io', moved: true }],
        });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'follows the key of the row a unique field finds, and the key the database generates',
    async () => {
      await withPushedContractRuntime(polyContext.contract, async (runtime) => {
        const features = new Collection({ runtime, context: polyContext }, 'Task', {
          namespaceId: 'public',
        })
          .variant('feature')
          .select('id', 'title', 'priority', 'pinnedById');
        await runtime.query("insert into people (id, name) values (1, 'Ada'), (2, 'Grace')");
        const upsert = (pinnedById: number, title: string, priority: number) =>
          features.upsert({
            create: { title, priority, pinnedById },
            update: { priority },
            conflictOn: ['pinnedById'],
          });
        expect([
          await upsert(1, 'Dark mode', 1),
          await upsert(1, 'Ignored', 2),
          await upsert(2, 'Export', 3),
        ]).toEqual([
          { id: 1, title: 'Dark mode', priority: 1, pinnedById: 1 },
          { id: 1, title: 'Dark mode', priority: 2, pinnedById: 1 },
          { id: expect.any(Number), title: 'Export', priority: 3, pinnedById: 2 },
        ]);
        expect(await runtime.query('select priority from features order by id')).toEqual([
          { priority: 2 },
          { priority: 3 },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );
});
