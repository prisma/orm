import postgresAdapter from '@internal/adapter-postgres/runtime';
import { all, Collection, orderByField } from '@internal/sql-orm-client';
import { createExecutionContext, createSqlExecutionStack } from '@internal/sql-runtime';
import postgresTarget from '@internal/target-postgres/runtime';
import { describe, expect, it } from 'vitest';
import polyContractJson from './fixtures/polymorphism/generated/contract.json' with {
  type: 'json',
};
import { deserializePolyContract, getPolyTestContext } from './helpers';
import { timeouts, withCollectionRuntime } from './integration-helpers';
import type { PgIntegrationRuntime } from './runtime-helpers';

const polyContext = getPolyTestContext();

function tasksOf(runtime: PgIntegrationRuntime) {
  return new Collection({ runtime, context: polyContext }, 'Task', { namespaceId: 'public' });
}

function projectsOf(runtime: PgIntegrationRuntime) {
  return new Collection({ runtime, context: polyContext }, 'Project', { namespaceId: 'public' });
}

async function withTasks(fn: (runtime: PgIntegrationRuntime) => Promise<void>): Promise<void> {
  await withCollectionRuntime(async (runtime) => {
    for (const table of ['features', 'epics', 'task_comments', 'tasks', 'projects_tbl', 'people']) {
      await runtime.query(`drop table if exists ${table}`);
    }
    await runtime.query('create table projects_tbl (id serial primary key, name text not null)');
    await runtime.query('create table people (id serial primary key, name text not null)');
    await runtime.query("insert into people (id, name) values (1, 'Ada')");
    await runtime.query(`
      create table tasks (
        id serial primary key,
        title text not null,
        type text not null,
        severity text,
        project_id integer references projects_tbl(id),
        reporter_id integer,
        pinned_by_id integer unique,
        bug_assignee_person_id integer
      )
    `);
    await runtime.query(`
      create table features (
        id integer primary key references tasks(id),
        priority integer not null,
        feature_assignee_person_id integer
      )
    `);
    await runtime.query(
      'create table epics (id integer primary key references tasks(id), scope text not null)',
    );
    await runtime.query(`
      create table task_comments (
        id serial primary key,
        body text not null,
        task_id integer references tasks(id)
      )
    `);
    await runtime.query("insert into projects_tbl (id, name) values (1, 'Core')");
    await runtime.query(`
      insert into tasks (id, title, type, severity, project_id) values
        (1, 'Crash', 'bug', 'high', 1),
        (2, 'Typo', 'bug', 'low', 1),
        (3, 'Freeze', 'bug', 'high', null),
        (4, 'Dark mode', 'feature', null, 1),
        (5, 'Export', 'feature', null, 1),
        (6, 'Search', 'feature', null, null)
    `);
    await runtime.query('insert into features (id, priority) values (4, 1), (5, 3), (6, 3)');
    await runtime.query(
      "insert into task_comments (id, body, task_id) values (1, 'seen', 1), (2, 'nice', 4)",
    );
    await runtime.query("select setval('tasks_id_seq', 6)");
    await fn(runtime);
  }, polyContext.contract);
}

async function stored(runtime: PgIntegrationRuntime) {
  return {
    tasks: await runtime.query('select id, title, type, severity from tasks order by id'),
    features: await runtime.query('select id, priority from features order by id'),
  };
}

describe('integration/polymorphism-variant-own-fields', () => {
  describe('update data sets a variant own field', () => {
    it(
      'on a variant that shares the base table',
      async () => {
        await withTasks(async (runtime) => {
          const updated = await tasksOf(runtime)
            .variant('bug')
            .where({ severity: 'high' })
            .select('id', 'severity')
            .updateAll({ severity: 'critical' });
          expect(updated).toEqual([
            { id: 1, severity: 'critical' },
            { id: 3, severity: 'critical' },
          ]);
          expect((await stored(runtime)).tasks).toEqual([
            { id: 1, title: 'Crash', type: 'bug', severity: 'critical' },
            { id: 2, title: 'Typo', type: 'bug', severity: 'low' },
            { id: 3, title: 'Freeze', type: 'bug', severity: 'critical' },
            { id: 4, title: 'Dark mode', type: 'feature', severity: null },
            { id: 5, title: 'Export', type: 'feature', severity: null },
            { id: 6, title: 'Search', type: 'feature', severity: null },
          ]);
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'in the own table of a variant, and in both tables at once',
      async () => {
        await withTasks(async (runtime) => {
          const features = tasksOf(runtime).variant('feature');
          const first = await features
            .where({ id: 4 })
            .updateFirst({ title: 'Dark theme', priority: 2 });
          const all = await features
            .where({ priority: 3 })
            .select('id', 'priority')
            .updateAll({ priority: 4 });
          const counted = await features.where({ id: 6 }).updateAndCount({ priority: 5 });
          expect({ first, all, counted, stored: await stored(runtime) }).toEqual({
            first: {
              id: 4,
              title: 'Dark theme',
              type: 'feature',
              projectId: 1,
              reporterId: null,
              pinnedById: null,
              priority: 2,
              assigneeId: null,
            },
            all: [
              { id: 5, priority: 4 },
              { id: 6, priority: 4 },
            ],
            counted: 1,
            stored: {
              tasks: [
                { id: 1, title: 'Crash', type: 'bug', severity: 'high' },
                { id: 2, title: 'Typo', type: 'bug', severity: 'low' },
                { id: 3, title: 'Freeze', type: 'bug', severity: 'high' },
                { id: 4, title: 'Dark theme', type: 'feature', severity: null },
                { id: 5, title: 'Export', type: 'feature', severity: null },
                { id: 6, title: 'Search', type: 'feature', severity: null },
              ],
              features: [
                { id: 4, priority: 2 },
                { id: 5, priority: 4 },
                { id: 6, priority: 5 },
              ],
            },
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'rolls back the base table when the write to the variant table fails',
      async () => {
        await withTasks(async (runtime) => {
          await expect(
            tasksOf(runtime)
              .variant('feature')
              .where({ id: 4 })
              .updateFirst({
                title: 'Dark theme',
                priority: null as unknown as number,
              }),
          ).rejects.toThrow();
          expect(await stored(runtime)).toMatchObject({
            tasks: expect.arrayContaining([
              { id: 4, title: 'Dark mode', type: 'feature', severity: null },
            ]),
            features: expect.arrayContaining([{ id: 4, priority: 1 }]),
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'through a nested variant updateAll and updateFirst',
      async () => {
        await withTasks(async (runtime) => {
          await projectsOf(runtime)
            .where({ id: 1 })
            .updateFirst({
              tasks: (tasks) => [
                tasks.variant('bug').where({ severity: 'low' }).updateAll({ severity: 'medium' }),
                tasks.variant('feature').where({ priority: 3 }).updateAll({ priority: 7 }),
              ],
            });
          await projectsOf(runtime)
            .where({ id: 1 })
            .updateFirst({
              tasks: (tasks) =>
                tasks
                  .variant('feature')
                  .where({ id: 4 })
                  .updateFirst({ title: 'Dark theme', priority: 8 }),
            });
          expect(await stored(runtime)).toEqual({
            tasks: [
              { id: 1, title: 'Crash', type: 'bug', severity: 'high' },
              { id: 2, title: 'Typo', type: 'bug', severity: 'medium' },
              { id: 3, title: 'Freeze', type: 'bug', severity: 'high' },
              { id: 4, title: 'Dark theme', type: 'feature', severity: null },
              { id: 5, title: 'Export', type: 'feature', severity: null },
              { id: 6, title: 'Search', type: 'feature', severity: null },
            ],
            features: [
              { id: 4, priority: 8 },
              { id: 5, priority: 7 },
              { id: 6, priority: 3 },
            ],
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      "in upsert's update data on a variant that shares the base table",
      async () => {
        await withTasks(async (runtime) => {
          const upserted = await tasksOf(runtime)
            .variant('bug')
            .select('id', 'severity')
            .upsert({
              create: { id: 2, title: 'Typo', severity: 'low' },
              update: { severity: 'medium' },
              conflictOn: ['id'],
            });
          expect({ upserted, stored: (await stored(runtime)).tasks[1] }).toEqual({
            upserted: { id: 2, severity: 'medium' },
            stored: { id: 2, title: 'Typo', type: 'bug', severity: 'medium' },
          });
        });
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('reads name a variant own field', () => {
    it(
      'in an object-form where, select, distinct and cursor',
      async () => {
        await withTasks(async (runtime) => {
          const bugs = tasksOf(runtime).variant('bug');
          const features = tasksOf(runtime).variant('feature');
          expect({
            bugWhere: await bugs.where({ severity: 'high' }).select('id').all(),
            featureWhere: await features.where({ priority: 3 }).select('id').all(),
            bugSelect: await bugs
              .select('id', 'severity')
              .orderBy((b) => b.id.asc())
              .all(),
            featureSelect: await features
              .select('id', 'priority')
              .orderBy((f) => f.id.asc())
              .all(),
            bugDistinct: await bugs
              .distinct('severity')
              .orderBy((b) => b.severity.asc())
              .select('severity')
              .all(),
            featureDistinct: await features
              .distinct('priority')
              .orderBy((f) => f.priority.asc())
              .select('priority')
              .all(),
            bugCursor: await bugs
              .orderBy((b) => b.severity.asc())
              .cursor({ severity: 'high' })
              .select('id')
              .all(),
            featureCursor: await features
              .orderBy((f) => f.priority.asc())
              .cursor({ priority: 1 })
              .select('id')
              .all(),
          }).toEqual({
            bugWhere: [{ id: 1 }, { id: 3 }],
            featureWhere: [{ id: 5 }, { id: 6 }],
            bugSelect: [
              { id: 1, severity: 'high' },
              { id: 2, severity: 'low' },
              { id: 3, severity: 'high' },
            ],
            featureSelect: [
              { id: 4, priority: 1 },
              { id: 5, priority: 3 },
              { id: 6, priority: 3 },
            ],
            bugDistinct: [{ severity: 'high' }, { severity: 'low' }],
            featureDistinct: [{ priority: 1 }, { priority: 3 }],
            bugCursor: [{ id: 2 }],
            featureCursor: [{ id: 5 }, { id: 6 }],
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'in distinctOn',
      async () => {
        await withTasks(async (runtime) => {
          expect({
            bugs: await tasksOf(runtime)
              .variant('bug')
              .orderBy([(b) => b.severity.asc(), (b) => b.id.desc()])
              .distinctOn('severity')
              .select('id', 'severity')
              .all(),
            features: await tasksOf(runtime)
              .variant('feature')
              .orderBy([(f) => f.priority.asc(), (f) => f.id.desc()])
              .distinctOn('priority')
              .select('id', 'priority')
              .all(),
          }).toEqual({
            bugs: [
              { id: 3, severity: 'high' },
              { id: 2, severity: 'low' },
            ],
            features: [
              { id: 4, priority: 1 },
              { id: 6, priority: 3 },
            ],
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'in groupBy and aggregates',
      async () => {
        await withTasks(async (runtime) => {
          const bugs = tasksOf(runtime).variant('bug');
          const features = tasksOf(runtime).variant('feature');
          expect({
            bugGroups: await bugs
              .groupBy('severity')
              .orderBy((g) => g.severity.asc())
              .aggregate((a) => ({ count: a.count() })),
            featureGroups: await features
              .groupBy('priority')
              .orderBy((g) => g.priority.asc())
              .aggregate((a) => ({ count: a.count() })),
            bugAggregate: await bugs.aggregate((a) => ({
              min: a.min('severity'),
              max: a.max('severity'),
            })),
            featureAggregate: await features.aggregate((a) => ({
              sum: a.sum('priority'),
              min: a.min('priority'),
              max: a.max('priority'),
            })),
          }).toEqual({
            bugGroups: [
              { severity: 'high', count: 2 },
              { severity: 'low', count: 1 },
            ],
            featureGroups: [
              { priority: 1, count: 1 },
              { priority: 3, count: 2 },
            ],
            bugAggregate: { min: 'high', max: 'low' },
            featureAggregate: { sum: 7, min: 1, max: 3 },
          });
        });
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('more surfaces on a field of the variant', () => {
    it(
      'first with an object filter, having, and a group after a limit',
      async () => {
        await withTasks(async (runtime) => {
          const bugs = tasksOf(runtime).variant('bug');
          const features = tasksOf(runtime).variant('feature');
          expect({
            bugFirst: await bugs.select('id').first({ severity: 'low' }),
            featureFirst: await features.select('id').first({ priority: 1 }),
            bugHaving: await bugs
              .groupBy('severity')
              .having((h) => h.count().gt(1))
              .aggregate((a) => ({ count: a.count() })),
            featureHaving: await features
              .groupBy('priority')
              .having((h) => h.max('priority').gt(1))
              .aggregate((a) => ({ count: a.count() })),
            featurePaged: await features
              .orderBy((f) => f.id.asc())
              .limit(2)
              .groupBy('priority')
              .orderBy((g) => g.priority.asc())
              .aggregate((a) => ({ count: a.count(), max: a.max('priority') })),
          }).toEqual({
            bugFirst: { id: 2 },
            featureFirst: { id: 4 },
            bugHaving: [{ severity: 'high', count: 2 }],
            featureHaving: [{ priority: 3, count: 2 }],
            featurePaged: [
              { priority: 1, count: 1, max: 1 },
              { priority: 3, count: 1, max: 3 },
            ],
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'include reducers and orderByField',
      async () => {
        await withTasks(async (runtime) => {
          const tasks = tasksOf(runtime);
          const bugs = tasks.variant('bug');
          const features = tasks.variant('feature');
          expect({
            reduced: await projectsOf(runtime)
              .select('id')
              .include('tasks', (t) => t.variant('feature').sum('priority'))
              .all(),
            maxSeverity: await projectsOf(runtime)
              .select('id')
              .include('tasks', (t) => t.variant('bug').max('severity'))
              .all(),
            bugOrder: await bugs
              .orderBy([orderByField(bugs, 'severity', 'desc', ['severity']), (b) => b.id.asc()])
              .select('id')
              .all(),
            featureOrder: await features
              .orderBy([
                orderByField(features, 'priority', 'desc', ['priority']),
                (f) => f.id.asc(),
              ])
              .select('id')
              .all(),
          }).toEqual({
            reduced: [{ id: 1, tasks: 4 }],
            maxSeverity: [{ id: 1, tasks: 'low' }],
            bugOrder: [{ id: 2 }, { id: 1 }, { id: 3 }],
            featureOrder: [{ id: 5 }, { id: 6 }, { id: 4 }],
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'updateAll on a variant with its own table returns the full rows it changed',
      async () => {
        await withTasks(async (runtime) => {
          expect(
            await tasksOf(runtime)
              .variant('feature')
              .where({ priority: 3 })
              .orderBy((f) => f.id.asc())
              .updateAll({ title: 'Later', priority: 4 }),
          ).toEqual([
            {
              id: 5,
              title: 'Later',
              type: 'feature',
              projectId: 1,
              reporterId: null,
              pinnedById: null,
              priority: 4,
              assigneeId: null,
            },
            {
              id: 6,
              title: 'Later',
              type: 'feature',
              projectId: null,
              reporterId: null,
              pinnedById: null,
              priority: 4,
              assigneeId: null,
            },
          ]);
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'a nested updateFirst on a variant that shares the base table',
      async () => {
        await withTasks(async (runtime) => {
          await projectsOf(runtime)
            .where({ id: 1 })
            .updateFirst({
              tasks: (tasks) =>
                tasks
                  .variant('bug')
                  .where({ id: 2 })
                  .updateFirst({ title: 'Typos', severity: 'medium' }),
            });
          expect((await stored(runtime)).tasks[1]).toEqual({
            id: 2,
            title: 'Typos',
            type: 'bug',
            severity: 'medium',
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      "connects and disconnects a variant's own relation, in the base table and in its own table",
      async () => {
        await withTasks(async (runtime) => {
          const tasks = tasksOf(runtime);
          const bug = await tasks
            .variant('bug')
            .where({ id: 1 })
            .select('id', 'assigneeId')
            .updateFirst({ assignee: (person) => person.connect({ id: 1 }) });
          const feature = await tasks
            .variant('feature')
            .where({ id: 4 })
            .select('id', 'assigneeId', 'priority')
            .updateFirst({ priority: 9, assignee: (person) => person.connect({ id: 1 }) });
          const disconnected = await tasks
            .variant('feature')
            .where({ id: 4 })
            .select('id', 'assigneeId')
            .updateFirst({ assignee: (person) => person.disconnect() });
          expect({
            bug,
            feature,
            disconnected,
            tasks: await runtime.query(
              'select id, bug_assignee_person_id from tasks where id in (1, 4) order by id',
            ),
          }).toEqual({
            bug: { id: 1, assigneeId: 1 },
            feature: { id: 4, assigneeId: 1, priority: 9 },
            disconnected: { id: 4, assigneeId: null },
            tasks: [
              { id: 1, bug_assignee_person_id: 1 },
              { id: 4, bug_assignee_person_id: null },
            ],
          });
        });
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('update values that read a field', () => {
    it(
      'set a field of the own table from a field of the same table',
      async () => {
        await withTasks(async (runtime) => {
          const updated = await tasksOf(runtime)
            .variant('feature')
            .where({ id: 4 })
            .select('id', 'priority')
            .updateFirst((f) => ({ priority: f.priority }));
          expect({ updated, stored: (await stored(runtime)).features[0] }).toEqual({
            updated: { id: 4, priority: 1 },
            stored: { id: 4, priority: 1 },
          });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'are refused before any statement when they read the other table of a variant with its own table',
      async () => {
        await withTasks(async (runtime) => {
          const features = tasksOf(runtime).variant('feature').where({ id: 4 });
          await expect(features.updateAndCount((f) => ({ priority: f.id }))).rejects.toMatchObject({
            code: 'ORM.OPERATION_UNSUPPORTED',
            message: 'Cannot set "priority" of model "Task" from column "id" of table "tasks"',
            meta: {
              model: 'Task',
              field: 'priority',
              column: 'id',
              table: 'tasks',
              reason: 'value-reads-other-table',
            },
          });
          expect(() => features.updateAll((f) => ({ projectId: f.priority }))).toThrow(
            expect.objectContaining({
              code: 'ORM.OPERATION_UNSUPPORTED',
              meta: expect.objectContaining({
                field: 'projectId',
                column: 'priority',
                table: 'features',
              }),
            }),
          );
          expect(await stored(runtime)).toMatchObject({
            features: expect.arrayContaining([{ id: 4, priority: 1 }]),
          });
        });
      },
      timeouts.spinUpPpgDev,
    );
  });

  it(
    "an update applies the update defaults of both tables the variant's row lives in",
    async () => {
      const json = JSON.parse(JSON.stringify(polyContractJson));
      const tables = json.storage.namespaces.public.entries.table;
      for (const table of ['tasks', 'features']) {
        tables[table].columns.stamped = { ...tables.tasks.columns.title, nullable: true };
      }
      json.domain.namespaces.public.models.Task.fields.taskStamp = {
        nullable: true,
        type: { codecId: 'pg/text@1', kind: 'scalar' },
      };
      json.domain.namespaces.public.models.Task.storage.fields.taskStamp = { column: 'stamped' };
      json.domain.namespaces.public.models.Feature.fields.featureStamp = {
        nullable: true,
        type: { codecId: 'pg/text@1', kind: 'scalar' },
      };
      json.domain.namespaces.public.models.Feature.storage.fields.featureStamp = {
        column: 'stamped',
      };
      json.execution = {
        executionHash: 'stamped',
        mutations: {
          defaults: ['tasks', 'features'].map((entry) => ({
            onUpdate: { id: 'uuidv4', kind: 'generator' },
            ref: { entry, field: 'stamped', namespace: 'public' },
          })),
        },
      };
      const contract = deserializePolyContract(json);
      const context = createExecutionContext({
        contract,
        stack: createSqlExecutionStack({ target: postgresTarget, adapter: postgresAdapter }),
      });
      await withCollectionRuntime(async (runtime) => {
        for (const table of ['features', 'epics', 'task_comments', 'tasks']) {
          await runtime.query(`drop table if exists ${table}`);
        }
        await runtime.query(`
          create table tasks (
            id serial primary key, title text not null, type text not null, severity text,
            project_id integer, reporter_id integer, pinned_by_id integer unique,
            bug_assignee_person_id integer, stamped text
          )
        `);
        await runtime.query(`
          create table features (
            id integer primary key references tasks(id), priority integer not null,
            feature_assignee_person_id integer, stamped text
          )
        `);
        await runtime.query(
          'create table epics (id integer primary key references tasks(id), scope text not null)',
        );
        await runtime.query(
          "insert into tasks (id, title, type) values (4, 'Dark mode', 'feature'), (5, 'Export', 'feature'), (6, 'Search', 'feature')",
        );
        await runtime.query('insert into features (id, priority) values (4, 1), (5, 3), (6, 3)');
        const features = new Collection({ runtime, context }, 'Task', {
          namespaceId: 'public',
        }).variant('feature');
        await features.where({ id: 4 }).updateFirst({ title: 'Dark theme' });
        await features.where({ id: 5 }).updateAll({ priority: 4 });
        const stamps = async (table: string) =>
          (
            await runtime.query<{ id: number; stamped: string | null }>(
              `select id, stamped from ${table} order by id`,
            )
          ).map(({ id, stamped }) => ({ id, stamped: stamped !== null }));
        expect({ tasks: await stamps('tasks'), features: await stamps('features') }).toEqual({
          tasks: [
            { id: 4, stamped: true },
            { id: 5, stamped: true },
            { id: 6, stamped: false },
          ],
          features: [
            { id: 4, stamped: true },
            { id: 5, stamped: true },
            { id: 6, stamped: false },
          ],
        });
      }, contract);
    },
    timeouts.spinUpPpgDev,
  );

  describe('select and include before variant()', () => {
    it(
      'keep the selection and the included relation',
      async () => {
        await withTasks(async (runtime) => {
          expect({
            selected: await tasksOf(runtime)
              .select('id', 'title')
              .variant('bug')
              .orderBy((b) => b.id.asc())
              .all(),
            included: await tasksOf(runtime)
              .include('comments', (comments) => comments.select('body'))
              .variant('feature')
              .where({ id: 4 })
              .first(),
          }).toEqual({
            selected: [
              { id: 1, title: 'Crash' },
              { id: 2, title: 'Typo' },
              { id: 3, title: 'Freeze' },
            ],
            included: {
              id: 4,
              title: 'Dark mode',
              type: 'feature',
              projectId: 1,
              reporterId: null,
              pinnedById: null,
              priority: 1,
              assigneeId: null,
              comments: [{ body: 'nice' }],
            },
          });
        });
      },
      timeouts.spinUpPpgDev,
    );
  });

  it(
    'a fragment made from variant() applies to that variant',
    async () => {
      await withTasks(async (runtime) => {
        const severe = tasksOf(runtime)
          .variant('bug')
          .fragment((bugs) => bugs.where({ severity: 'high' }).select('id', 'severity'));
        expect(
          await tasksOf(runtime)
            .variant('bug')
            .orderBy((bug) => bug.id.asc())
            .with(severe)
            .all(),
        ).toEqual([
          { id: 1, severity: 'high' },
          { id: 3, severity: 'high' },
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'where(all()) after variant() deletes every row of the variant and no other',
    async () => {
      await withTasks(async (runtime) => {
        await runtime.query('delete from task_comments');
        const deleted = await tasksOf(runtime).variant('bug').where(all()).deleteAndCount();
        expect({ deleted, stored: (await stored(runtime)).tasks }).toEqual({
          deleted: 3,
          stored: [
            { id: 4, title: 'Dark mode', type: 'feature', severity: null },
            { id: 5, title: 'Export', type: 'feature', severity: null },
            { id: 6, title: 'Search', type: 'feature', severity: null },
          ],
        });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'a create through variant() returns only the selected own fields',
    async () => {
      await withTasks(async (runtime) => {
        expect({
          bug: await tasksOf(runtime)
            .variant('bug')
            .select('severity')
            .create({ title: 'Leak', severity: 'low' }),
          feature: await tasksOf(runtime)
            .variant('feature')
            .select('priority')
            .create({ id: 20, title: 'Sync', priority: 2 }),
        }).toEqual({ bug: { severity: 'low' }, feature: { priority: 2 } });
      });
    },
    timeouts.spinUpPpgDev,
  );
});
