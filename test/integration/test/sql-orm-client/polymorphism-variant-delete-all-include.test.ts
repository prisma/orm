import { all, Collection } from '@internal/sql-orm-client';
import { blindCast } from '@internal/utils/casts';
import { describe, expect, it } from 'vitest';
import { getPolyTestContext, type IncludeStrategy, includeStrategies } from './helpers';
import {
  expectPerRelationStatements,
  timeouts,
  withCollectionRuntime,
} from './integration-helpers';
import type { PgIntegrationRuntime } from './runtime-helpers';

function tasksOf(runtime: PgIntegrationRuntime, strategy: IncludeStrategy) {
  return new Collection({ runtime, context: getPolyTestContext(strategy) }, 'Task', {
    namespaceId: 'public',
  });
}

async function setupVariantAssigneeSchema(runtime: PgIntegrationRuntime): Promise<void> {
  await runtime.query('drop table if exists task_comments');
  await runtime.query('drop table if exists epics');
  await runtime.query('drop table if exists features');
  await runtime.query('drop table if exists tasks');
  await runtime.query('drop table if exists people');
  await runtime.query(`
    create table people (
      id integer primary key,
      name text not null
    )
  `);
  await runtime.query(`
    create table tasks (
      id integer primary key,
      title text not null,
      type text not null,
      severity text,
      project_id integer,
      reporter_id integer,
      pinned_by_id integer unique,
      bug_assignee_person_id integer references people(id)
    )
  `);
  await runtime.query(`
    create table features (
      id integer primary key references tasks(id) on delete cascade,
      priority integer not null,
      feature_assignee_person_id integer references people(id)
    )
  `);
  await runtime.query("insert into people (id, name) values (101, 'Ada'), (102, 'Grace')");
  await runtime.query(`
    insert into tasks (id, title, type, severity, bug_assignee_person_id)
    values
      (1, 'Crash', 'bug', 'critical', 101),
      (2, 'Layout glitch', 'bug', 'minor', null),
      (3, 'Dark mode', 'feature', null, null),
      (4, 'Audit log', 'feature', null, null)
  `);
  await runtime.query(`
    insert into features (id, priority, feature_assignee_person_id)
    values
      (3, 7, 102),
      (4, 3, null)
  `);
}

async function remainingTaskIds(runtime: PgIntegrationRuntime): Promise<unknown[]> {
  const rows = await runtime.query('select id from tasks order by id');
  return rows.map((row) => row['id']);
}

describe.each(includeStrategies)(
  'integration/polymorphism-variant-delete-all-include (%s)',
  (strategy) => {
    it(
      'deleteAll on STI Bugs returns each deleted Bug with its variant-declared assignee',
      async () => {
        await withCollectionRuntime(async (runtime) => {
          await setupVariantAssigneeSchema(runtime);

          runtime.resetExecutions();
          const rows = await tasksOf(runtime, strategy)
            .variant('bug')
            .select('id', 'title', 'type')
            .orderBy((task) => task.id.desc())
            .include('assignee', (person) => person.select('id', 'name'))
            .where((task) => task.id.gt(0))
            .deleteAll();
          expectPerRelationStatements(runtime, strategy, 3);

          expect(rows).toEqual([
            {
              id: 2,
              title: 'Layout glitch',
              type: 'bug',
              assignee: null,
            },
            {
              id: 1,
              title: 'Crash',
              type: 'bug',
              assignee: { id: 101, name: 'Ada' },
            },
          ]);
          expect(await remainingTaskIds(runtime)).toEqual([3, 4]);
        }, getPolyTestContext().contract);
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'deleteAll on MTI Features returns each deleted Feature with its variant-declared assignee',
      async () => {
        await withCollectionRuntime(async (runtime) => {
          await setupVariantAssigneeSchema(runtime);

          runtime.resetExecutions();
          const rows = await tasksOf(runtime, strategy)
            .variant('feature')
            .select('id', 'title', 'type')
            .orderBy((task) => task.id.desc())
            .include('assignee', (person) => person.select('id', 'name'))
            .where((task) => task.id.gt(0))
            .deleteAll();
          expectPerRelationStatements(runtime, strategy, 3);

          expect(rows).toEqual([
            {
              id: 4,
              title: 'Audit log',
              type: 'feature',
              assignee: null,
            },
            {
              id: 3,
              title: 'Dark mode',
              type: 'feature',
              assignee: { id: 102, name: 'Grace' },
            },
          ]);
          expect(await remainingTaskIds(runtime)).toEqual([1, 2]);
        }, getPolyTestContext().contract);
      },
      timeouts.spinUpPpgDev,
    );
  },
);

describe('integration/polymorphism-variant-delete-all-include: a variant is not a filter', () => {
  it(
    'deleteAll after variant() alone is refused and deletes nothing; after where(all()) it deletes every row of the variant',
    async () => {
      await withCollectionRuntime(async (runtime) => {
        await setupVariantAssigneeSchema(runtime);
        const bugs = tasksOf(runtime, 'join').variant('bug');

        runtime.resetExecutions();
        const unfiltered = blindCast<
          { deleteAll(): unknown },
          'variant() is not a filter, so the types are to refuse deleteAll() on it; the cast stands for a JavaScript caller, whom the run-time check stops'
        >(bugs);
        expect(() => unfiltered.deleteAll()).toThrow(
          expect.objectContaining({ code: 'ORM.WHERE_MISSING' }),
        );
        expect(runtime.executions).toHaveLength(0);
        expect(await remainingTaskIds(runtime)).toEqual([1, 2, 3, 4]);

        expect(await bugs.where(all()).deleteAndCount()).toBe(2);
        expect(await remainingTaskIds(runtime)).toEqual([3, 4]);
      }, getPolyTestContext().contract);
    },
    timeouts.spinUpPpgDev,
  );
});
