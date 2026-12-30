import postgresAdapter from '@internal/adapter-postgres/runtime';
import { Collection } from '@internal/sql-orm-client';
import { createExecutionContext, createSqlExecutionStack } from '@internal/sql-runtime';
import postgresTarget, { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { describe, expect, it } from 'vitest';
import type { Contract as DefaultedContract } from './fixtures/polymorphism-discriminator-default/generated/contract';
import defaultedContractJson from './fixtures/polymorphism-discriminator-default/generated/contract.json' with {
  type: 'json',
};
import { getPolyTestContext } from './helpers';
import { timeouts, withPushedContractRuntime } from './integration-helpers';
import type { PgIntegrationRuntime } from './runtime-helpers';

const plainContext = getPolyTestContext();
const defaultedContract = new PostgresContractSerializer().deserializeContract<DefaultedContract>(
  defaultedContractJson,
);
const defaultedContext = createExecutionContext({
  contract: defaultedContract,
  stack: createSqlExecutionStack({ target: postgresTarget, adapter: postgresAdapter }),
});

const options = { namespaceId: 'public' };

function plain(runtime: PgIntegrationRuntime) {
  const context = { runtime, context: plainContext };
  return {
    tasks: new Collection(context, 'Task', options),
    projects: new Collection(context, 'Project', options),
    comments: new Collection(context, 'TaskComment', options),
    labels: new Collection(context, 'Label', options),
  };
}

function defaulted(runtime: PgIntegrationRuntime) {
  const context = { runtime, context: defaultedContext };
  return {
    tasks: new Collection(context, 'Task', options),
    projects: new Collection(context, 'Project', options),
  };
}

/** The outcome of a call: what it threw, whether it threw at once or rejected. */
async function refusalOf(call: () => PromiseLike<unknown>): Promise<unknown> {
  try {
    await call();
  } catch (error) {
    if (error instanceof Error && 'code' in error && 'meta' in error) {
      return { code: error.code, meta: error.meta };
    }
    throw error;
  }
  throw new Error('expected the call to be refused');
}

function variantRequired(method: string, variants: readonly string[]) {
  return {
    code: 'ORM.VARIANT_REQUIRED',
    meta: { method, model: 'Task', namespaceId: 'public', variants },
  };
}

function fieldRequired(method: string, field: string, variant: string) {
  return { code: 'ORM.FIELD_REQUIRED', meta: { method, model: 'Task', field, variant } };
}

async function countsOf(runtime: PgIntegrationRuntime, tables: readonly string[]) {
  const counts: Record<string, unknown> = {};
  for (const table of tables) {
    const [row] = await runtime.query<{ count: number }>(
      `select count(*)::int as count from ${table}`,
    );
    counts[table] = row?.count;
  }
  return counts;
}

describe('integration/polymorphism-writes-through-a-variant', () => {
  describe('a create on the base model without variant()', () => {
    it(
      'is refused, with the discriminator given or left out, and writes nothing',
      async () => {
        await withPushedContractRuntime(plainContext.contract, async (runtime) => {
          const { tasks } = plain(runtime);
          const variants = ['bug', 'epic', 'feature'];
          const row = { title: 'Dark mode', type: 'feature' };

          expect({
            // @ts-expect-error a create on a polymorphic model needs variant()
            create: await refusalOf(() => tasks.create(row)),
            // @ts-expect-error a create on a polymorphic model needs variant()
            withoutType: await refusalOf(() => tasks.create({ title: 'Dark mode' })),
            // @ts-expect-error a create on a polymorphic model needs variant()
            createAll: await refusalOf(() => tasks.createAll([row])),
            noRows: await refusalOf(() => tasks.createAll([])),
            // @ts-expect-error a create on a polymorphic model needs variant()
            createAndCount: await refusalOf(() => tasks.createAndCount([row])),
            upsert: await refusalOf(() =>
              // @ts-expect-error a create on a polymorphic model needs variant()
              tasks.upsert({ create: { id: 1, ...row }, update: { title: 'Dark' } }),
            ),
          }).toEqual({
            create: variantRequired('create', variants),
            withoutType: variantRequired('create', variants),
            createAll: variantRequired('createAll', variants),
            noRows: variantRequired('createAll', variants),
            createAndCount: variantRequired('createAndCount', variants),
            upsert: variantRequired('upsert', variants),
          });
          expect(await countsOf(runtime, ['tasks', 'features'])).toEqual({ tasks: 0, features: 0 });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'is refused when the discriminator has a default',
      async () => {
        await withPushedContractRuntime(defaultedContract, async (runtime) => {
          const { tasks, projects } = defaulted(runtime);
          const variants = ['bug', 'feature'];
          const row = { title: 'Crash' };

          expect({
            // @ts-expect-error a create on a polymorphic model needs variant()
            create: await refusalOf(() => tasks.create(row)),
            // @ts-expect-error a create on a polymorphic model needs variant()
            createAll: await refusalOf(() => tasks.createAll([row])),
            // @ts-expect-error a create on a polymorphic model needs variant()
            createAndCount: await refusalOf(() => tasks.createAndCount([row])),
            upsert: await refusalOf(() =>
              // @ts-expect-error a create on a polymorphic model needs variant()
              tasks.upsert({ create: { id: 1, ...row }, update: { title: 'Dark' } }),
            ),
            nested: await refusalOf(() =>
              projects.create({
                name: 'Launch',
                // @ts-expect-error a create on a polymorphic target needs variant()
                tasks: (related) => related.create(row),
              }),
            ),
          }).toEqual({
            create: variantRequired('create', variants),
            createAll: variantRequired('createAll', variants),
            createAndCount: variantRequired('createAndCount', variants),
            upsert: variantRequired('upsert', variants),
            nested: variantRequired('create', variants),
          });
          expect(await countsOf(runtime, ['projects', 'tasks', 'features'])).toEqual({
            projects: 0,
            tasks: 0,
            features: 0,
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'is refused through a relation of every kind, and the parent is not written',
      async () => {
        await withPushedContractRuntime(plainContext.contract, async (runtime) => {
          const { projects, comments, labels, tasks } = plain(runtime);
          await runtime.query("insert into projects_tbl (id, name) values (100, 'Core')");
          const row = { title: 'Dark mode', type: 'feature' };

          expect({
            oneToMany: await refusalOf(() =>
              projects.create({
                name: 'Launch',
                // @ts-expect-error a create on a polymorphic target needs variant()
                tasks: (related) => related.create([row]),
              }),
            ),
            onUpdate: await refusalOf(() =>
              projects.where({ id: 100 }).updateFirst({
                name: 'Renamed',
                // @ts-expect-error a create on a polymorphic target needs variant()
                tasks: (related) => related.create(row),
              }),
            ),
            manyToOne: await refusalOf(() =>
              comments.create({
                body: 'Nice',
                // @ts-expect-error a create on a polymorphic target needs variant()
                task: (related) => related.create(row),
              }),
            ),
            manyToMany: await refusalOf(() =>
              labels.create({
                name: 'ui',
                // @ts-expect-error a create on a polymorphic target needs variant()
                tasks: (related) => related.create(row),
              }),
            ),
            deeper: await refusalOf(() =>
              tasks.variant('bug').create({
                title: 'Crash',
                severity: 'high',
                project: (project) =>
                  project.create({
                    name: 'Launch',
                    // @ts-expect-error a create on a polymorphic target needs variant()
                    tasks: (related) => related.create(row),
                  }),
              }),
            ),
          }).toEqual({
            oneToMany: variantRequired('create', ['bug', 'epic', 'feature']),
            onUpdate: variantRequired('create', ['bug', 'epic', 'feature']),
            manyToOne: variantRequired('create', ['bug', 'epic', 'feature']),
            manyToMany: variantRequired('create', ['bug', 'epic', 'feature']),
            deeper: variantRequired('create', ['bug', 'epic', 'feature']),
          });
          expect(await countsOf(runtime, ['tasks', 'features', 'task_comments', 'labels'])).toEqual(
            { tasks: 0, features: 0, task_comments: 0, labels: 0 },
          );
          expect(await runtime.query('select id, name from projects_tbl')).toEqual([
            { id: 100, name: 'Core' },
          ]);
        });
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('a create on a variant without a required field of the variant', () => {
    it(
      'is refused on a variant that shares the base table, and writes nothing',
      async () => {
        await withPushedContractRuntime(plainContext.contract, async (runtime) => {
          const { tasks, projects, comments, labels } = plain(runtime);
          const bugs = tasks.variant('bug');
          await runtime.query(
            "insert into tasks (id, title, type, severity) values (1, 'Crash', 'bug', 'high')",
          );

          expect({
            // @ts-expect-error severity is required
            create: await refusalOf(() => bugs.create({ title: 'Hang' })),
            // @ts-expect-error severity is not nullable
            nullValue: await refusalOf(() => bugs.create({ title: 'Hang', severity: null })),
            withCallback: await refusalOf(() =>
              // @ts-expect-error severity is required
              bugs.create({ title: 'Hang', comments: (c) => c.create({ body: 'Seen' }) }),
            ),
            createAll: await refusalOf(() =>
              // @ts-expect-error severity is required
              bugs.createAll([{ title: 'Hang', severity: 'low' }, { title: 'Hang' }]),
            ),
            // @ts-expect-error severity is required
            createAndCount: await refusalOf(() => bugs.createAndCount([{ title: 'Hang' }])),
            upsertNew: await refusalOf(() =>
              // @ts-expect-error severity is required
              bugs.upsert({ create: { id: 2, title: 'Hang' }, update: { title: 'Hang' } }),
            ),
            upsertExisting: await refusalOf(() =>
              // @ts-expect-error severity is required
              bugs.upsert({ create: { id: 1, title: 'Hang' }, update: { title: 'Hang' } }),
            ),
            nested: await refusalOf(() =>
              projects.create({
                name: 'Launch',
                // @ts-expect-error severity is required
                tasks: (related) => related.variant('bug').create({ title: 'Hang' }),
              }),
            ),
            manyToOne: await refusalOf(() =>
              comments.create({
                body: 'Seen',
                // @ts-expect-error severity is required
                task: (related) => related.variant('bug').create({ title: 'Hang' }),
              }),
            ),
            manyToMany: await refusalOf(() =>
              labels.create({
                name: 'ui',
                // @ts-expect-error severity is required
                tasks: (related) => related.variant('bug').create({ title: 'Hang' }),
              }),
            ),
          }).toEqual({
            create: fieldRequired('create', 'severity', 'bug'),
            nullValue: fieldRequired('create', 'severity', 'bug'),
            withCallback: fieldRequired('create', 'severity', 'bug'),
            createAll: fieldRequired('createAll', 'severity', 'bug'),
            createAndCount: fieldRequired('createAndCount', 'severity', 'bug'),
            upsertNew: fieldRequired('upsert', 'severity', 'bug'),
            upsertExisting: fieldRequired('upsert', 'severity', 'bug'),
            nested: fieldRequired('create', 'severity', 'bug'),
            manyToOne: fieldRequired('create', 'severity', 'bug'),
            manyToMany: fieldRequired('create', 'severity', 'bug'),
          });
          expect({
            tasks: await runtime.query('select id, title, type, severity from tasks'),
            others: await countsOf(runtime, ['projects_tbl', 'task_comments', 'labels']),
          }).toEqual({
            tasks: [{ id: 1, title: 'Crash', type: 'bug', severity: 'high' }],
            others: { projects_tbl: 0, task_comments: 0, labels: 0 },
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'is refused on a variant with its own table, and writes neither table',
      async () => {
        await withPushedContractRuntime(plainContext.contract, async (runtime) => {
          const { tasks, projects } = plain(runtime);
          const features = tasks.variant('feature');

          expect({
            // @ts-expect-error priority is required
            create: await refusalOf(() => features.create({ title: 'Export' })),
            // @ts-expect-error priority is required
            createAll: await refusalOf(() => features.createAll([{ title: 'Export' }])),
            upsert: await refusalOf(() =>
              // @ts-expect-error priority is required
              features.upsert({ create: { id: 1, title: 'Export' }, update: { title: 'Export' } }),
            ),
            nested: await refusalOf(() =>
              projects.create({
                name: 'Launch',
                // @ts-expect-error priority is required
                tasks: (related) => related.variant('feature').create([{ title: 'Export' }]),
              }),
            ),
          }).toEqual({
            create: fieldRequired('create', 'priority', 'feature'),
            createAll: fieldRequired('createAll', 'priority', 'feature'),
            upsert: fieldRequired('upsert', 'priority', 'feature'),
            nested: fieldRequired('create', 'priority', 'feature'),
          });
          expect(await countsOf(runtime, ['projects_tbl', 'tasks', 'features'])).toEqual({
            projects_tbl: 0,
            tasks: 0,
            features: 0,
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'may leave out a required field that has a default or a generator',
      async () => {
        await withPushedContractRuntime(defaultedContract, async (runtime) => {
          const { tasks } = defaulted(runtime);

          const bug = await tasks.variant('bug').create({ title: 'Crash', severity: 'high' });
          const feature = await tasks.variant('feature').create({ title: 'Export', priority: 1 });

          expect([bug, feature]).toEqual([
            {
              id: 1,
              title: 'Crash',
              type: 'bug',
              projectId: null,
              severity: 'high',
              rank: 3,
              note: null,
            },
            {
              id: 2,
              title: 'Export',
              type: 'feature',
              projectId: null,
              priority: 1,
              stage: 'idea',
              token: expect.stringMatching(/^[0-9a-f-]{36}$/),
            },
          ]);
        });
      },
      timeouts.spinUpPpgDev,
    );
  });
});
