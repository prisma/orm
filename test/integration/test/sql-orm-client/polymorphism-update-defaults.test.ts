import postgresAdapter from '@internal/adapter-postgres/runtime';
import { Collection } from '@internal/sql-orm-client';
import { createExecutionContext, createSqlExecutionStack } from '@internal/sql-runtime';
import postgresTarget, { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { describe, expect, it } from 'vitest';
import type { Contract } from './fixtures/polymorphism-update-defaults/generated/contract';
import contractJson from './fixtures/polymorphism-update-defaults/generated/contract.json' with {
  type: 'json',
};
import { timeouts, withPushedContractRuntime } from './integration-helpers';
import type { PgIntegrationRuntime } from './runtime-helpers';

const contract = new PostgresContractSerializer().deserializeContract<Contract>(contractJson);
const context = createExecutionContext({
  contract,
  stack: createSqlExecutionStack({ target: postgresTarget, adapter: postgresAdapter }),
});

function tasksOf(runtime: PgIntegrationRuntime) {
  return new Collection({ runtime, context }, 'Task', { namespaceId: 'public' });
}

async function withTasks(fn: (runtime: PgIntegrationRuntime) => Promise<void>): Promise<void> {
  await withPushedContractRuntime(contract, async (runtime) => {
    const old = '2020-01-01T00:00:00Z';
    await runtime.query("insert into people (id, name) values (1, 'Ada')");
    await runtime.query(`
      insert into tasks (id, title, type, updated_at) values
        (1, 'a', 'feature', '${old}'), (2, 'a', 'feature', '${old}'),
        (3, 'b', 'feature', '${old}'), (4, 'c', 'bug', '${old}')
    `);
    await runtime.query(`
      insert into features (id, priority, estimate, title, updated_at) values
        (1, 1, 5, 'x', '${old}'), (2, 2, 8, 'y', '${old}'), (3, 3, 13, 'a', '${old}')
    `);
    await runtime.query("insert into task_comments (id, body) values (9, 'nice')");
    await fn(runtime);
  });
}

async function movedIds(runtime: PgIntegrationRuntime) {
  const moved = async (table: 'tasks' | 'features') =>
    (
      await runtime.query<{ id: number }>(
        `select id from ${table} where updated_at > '2020-01-01T00:00:00Z' order by id`,
      )
    ).map(({ id }) => id);
  return { tasks: await moved('tasks'), features: await moved('features') };
}

describe('integration/polymorphism-update-defaults', () => {
  it(
    'an update that sets a field of either table moves the timestamps of both to one value',
    async () => {
      await withTasks(async (runtime) => {
        const features = tasksOf(runtime).variant('feature');
        const first = await features.where({ id: 1 }).updateFirst({ title: 'A' });
        await features.where({ id: 2 }).updateAll({ priority: 9 });
        expect(await movedIds(runtime)).toEqual({ tasks: [1, 2], features: [1, 2] });
        expect(first?.featureStamp).toEqual(first?.updatedAt);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'a foreign key the row holds moves both timestamps, and a callback that only writes related rows moves neither',
    async () => {
      await withTasks(async (runtime) => {
        const features = tasksOf(runtime).variant('feature');
        const linked = await features
          .where({ id: 1 })
          .updateFirst({ comments: (comments) => comments.connect({ id: 9 }) });
        expect(linked).toMatchObject({ id: 1, title: 'a', label: 'x', priority: 1 });
        const throughBase = await tasksOf(runtime)
          .where({ id: 1 })
          .updateFirst({ comments: (comments) => comments.connect({ id: 9 }) });
        expect(throughBase).toEqual(linked);
        expect(await movedIds(runtime)).toEqual({ tasks: [], features: [] });
        expect(await runtime.query('select task_id from task_comments')).toEqual([{ task_id: 1 }]);

        await features
          .where({ id: 2 })
          .updateFirst({ assignee: (assignee) => assignee.connect({ id: 1 }) });
        await features.where({ id: 3 }).updateFirst({ owner: (owner) => owner.connect({ id: 1 }) });
        expect(await movedIds(runtime)).toEqual({ tasks: [2, 3], features: [2, 3] });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'a create gives two fields whose columns share a name each its own value',
    async () => {
      await withTasks(async (runtime) => {
        const labels = tasksOf(runtime).variant('feature').select('title', 'label');
        const row = { title: 'Export', label: 'io', priority: 3, estimate: 8 };
        expect([
          await labels.create({ id: 7, ...row }),
          ...(await labels.createAll([{ id: 8, ...row }]).toArray()),
        ]).toEqual([
          { title: 'Export', label: 'io' },
          { title: 'Export', label: 'io' },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    "a value may read another field of the variant's own table",
    async () => {
      await withTasks(async (runtime) => {
        expect(
          await tasksOf(runtime)
            .variant('feature')
            .where({ id: 1 })
            .select('priority', 'estimate')
            .updateFirst((feature) => ({ priority: feature.estimate })),
        ).toEqual({ priority: 5, estimate: 5 });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'a cursor over two fields whose columns share a name compares each with its own value',
    async () => {
      await withTasks(async (runtime) => {
        const page = tasksOf(runtime)
          .variant('feature')
          .orderBy([(feature) => feature.title.asc(), (feature) => feature.label.asc()])
          .select('id', 'title', 'label');
        expect(await page.cursor({ title: 'a', label: 'x' }).all()).toEqual([
          { id: 2, title: 'a', label: 'y' },
          { id: 3, title: 'b', label: 'a' },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );
});
