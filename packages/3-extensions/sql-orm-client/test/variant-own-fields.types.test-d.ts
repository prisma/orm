import { describe, expectTypeOf, test } from 'vitest';
import type { Collection } from '../src/collection';
import type { CollectionRowOf } from '../src/collection-types';
import { all } from '../src/filters';
import { orderByField } from '../src/fragments';
import type { Contract } from './fixtures/polymorphism/generated/contract';

declare const tasks: Collection<Contract, 'Task'>;

const bugs = tasks.variant('bug');
const features = tasks.variant('feature');

describe('after variant(), update data', () => {
  test('sets a field of the variant, in the base table or in its own table', () => {
    bugs.where({ id: 1 }).updateAll({ severity: 'low' });
    bugs.where({ id: 1 }).updateFirst({ title: 'Crash', severity: 'low' });
    bugs.where({ id: 1 }).updateAndCount((bug) => ({ severity: bug.title }));
    features.where({ id: 1 }).updateAll({ priority: 2 });
    features.where({ id: 1 }).updateFirst({ title: 'Dark mode', priority: 2 });
    features.where({ id: 1 }).updateAndCount(() => ({ priority: 2 }));
  });

  test("refuses a field of another variant, and the variant's field before variant()", () => {
    // @ts-expect-error priority is a field of Feature
    bugs.where({ id: 1 }).updateAll({ priority: 2 });
    // @ts-expect-error severity is a field of Bug
    features.where({ id: 1 }).updateFirst({ severity: 'low' });
    // @ts-expect-error severity is a field of Bug, and this collection is not narrowed to it
    tasks.where({ id: 1 }).updateAll({ severity: 'low' });
  });

  test("in upsert's update data", () => {
    bugs.upsert({
      create: { title: 'Crash', severity: 'high' },
      update: { severity: 'low' },
      conflictOn: ['id'],
    });
    bugs.upsert({
      create: { title: 'Crash', severity: 'high' },
      // @ts-expect-error priority is a field of Feature
      update: { priority: 1 },
      conflictOn: ['id'],
    });
    features.upsert({
      create: { title: 'Dark mode', priority: 1 },
      update: { title: 'Dark theme', priority: 2 },
      conflictOn: ['pinnedById'],
    });
    features.upsert({
      create: { title: 'Dark mode', priority: 1 },
      // @ts-expect-error severity is a field of Bug
      update: { severity: 'low' },
    });
  });
});

describe('after variant(), reads', () => {
  test('filter on a field of the variant in object form', async () => {
    bugs.where({ severity: 'low' });
    features.where({ priority: 1, title: 'Dark mode' });
    expectTypeOf(await bugs.first({ severity: 'low' })).toEqualTypeOf<CollectionRowOf<
      typeof bugs
    > | null>();
    // @ts-expect-error priority is a field of Feature
    bugs.where({ priority: 1 });
  });

  test('select a field of the variant, with the discriminator narrowed', async () => {
    expectTypeOf(await bugs.select('id', 'severity', 'type').all()).toEqualTypeOf<
      { id: number; severity: string; type: 'bug' }[]
    >();
    expectTypeOf(await features.select('priority').all()).toEqualTypeOf<{ priority: number }[]>();
    // @ts-expect-error priority is a field of Feature
    bugs.select('priority');
  });

  test('group by, distinct, distinctOn and cursor on a field of the variant', async () => {
    expectTypeOf(
      await bugs.groupBy('severity').aggregate((a) => ({ count: a.count() })),
    ).toEqualTypeOf<{ severity: string; count: number }[]>();
    features.groupBy('priority').having((h) => h.max('priority').gt(1));
    features.groupBy('priority').orderBy((g) => g.priority.asc());
    bugs.distinct('severity');
    features.orderBy((f) => f.priority.asc()).distinctOn('priority');
    features.orderBy((f) => f.priority.asc()).cursor({ priority: 1 });
    // @ts-expect-error priority is a field of Feature
    bugs.groupBy('priority');
    // @ts-expect-error priority is a field of Feature
    bugs.distinct('priority');
    // @ts-expect-error priority is a field of Feature
    bugs.orderBy((b) => b.id.asc()).cursor({ priority: 1 });
  });

  test('aggregate a field of the variant', async () => {
    expectTypeOf(
      await features.aggregate((a) => ({
        sum: a.sum('priority'),
        min: a.min('priority'),
        max: a.max('priority'),
        count: a.count(),
      })),
    ).toEqualTypeOf<{
      sum: number | null;
      min: number | null;
      max: number | null;
      count: number;
    }>();
    expectTypeOf(await bugs.aggregate((a) => ({ max: a.max('severity') }))).toEqualTypeOf<{
      max: string | null;
    }>();
    // @ts-expect-error priority is a field of Feature
    bugs.aggregate((a) => ({ sum: a.sum('priority') }));
  });
});

describe('after variant(), prepared reads', () => {
  test('filter on a field of the variant in object form', () => {
    bugs.prepared.first({ severity: 'low' });
    bugs.prepared.first({ severity: 'low' }, () => {});
    features.prepared.firstOrThrow({ priority: 1, title: 'Dark mode' });
    features.prepared.firstOrThrow({ priority: 1 }, () => {});
    // @ts-expect-error priority is a field of Feature
    bugs.prepared.first({ priority: 1 });
    // @ts-expect-error severity is a field of Bug
    features.prepared.firstOrThrow({ severity: 'low' });
  });

  test('aggregate a field of the variant', () => {
    features.prepared.aggregate((a) => ({ sum: a.sum('priority') }));
    // @ts-expect-error priority is a field of Feature
    bugs.prepared.aggregate((a) => ({ sum: a.sum('priority') }));
  });
});

describe('select and include before variant()', () => {
  test('stay in the row', async () => {
    expectTypeOf(await tasks.select('id', 'title').variant('bug').all()).toEqualTypeOf<
      { id: number; title: string }[]
    >();
    expectTypeOf(await tasks.select('id', 'type').variant('bug').first()).toEqualTypeOf<{
      id: number;
      type: 'bug';
    } | null>();
    const withComments = await tasks.include('comments').variant('bug').first();
    expectTypeOf<NonNullable<typeof withComments>['severity']>().toEqualTypeOf<string>();
    expectTypeOf<NonNullable<typeof withComments>['type']>().toEqualTypeOf<'bug'>();
    expectTypeOf<NonNullable<typeof withComments>['comments']>().toEqualTypeOf<
      { id: number; body: string; taskId: number | null }[]
    >();
  });
});

describe('variant() is not a filter', () => {
  test('a bulk write needs where, and where(all()) writes every row of the variant', () => {
    // @ts-expect-error a variant is not a filter
    tasks.variant('bug').deleteAll();
    // @ts-expect-error a variant is not a filter
    tasks.variant('feature').updateAll({ priority: 1 });
    tasks.variant('bug').where(all()).deleteAll();
    tasks.variant('feature').where(all()).updateAll({ priority: 1 });
  });
});

declare const projects: Collection<Contract, 'Project'>;

describe('after variant(), include reducers and orderByField', () => {
  test('reduce a field of the variant', async () => {
    const rows = await projects.include('tasks', (t) => t.variant('feature').sum('priority')).all();
    expectTypeOf<(typeof rows)[number]['tasks']>().toEqualTypeOf<number | null>();
    projects.include('tasks', (t) => t.variant('bug').max('severity'));
    // @ts-expect-error priority is a field of Feature
    projects.include('tasks', (t) => t.variant('bug').sum('priority'));
  });

  test('orderByField takes a field of the variant', () => {
    bugs.orderBy(orderByField(bugs, 'severity', 'asc', ['severity', 'title']));
    // @ts-expect-error priority is a field of Feature
    orderByField(bugs, 'priority', 'asc', ['priority']);
    // @ts-expect-error severity is a field of Bug, and this collection is not narrowed to it
    orderByField(tasks, 'severity', 'asc', ['severity']);
  });
});

describe('after variant(), update relations', () => {
  test("takes the variant's own relations", () => {
    features.where({ id: 1 }).updateFirst({ assignee: (person) => person.connect({ id: 1 }) });
    bugs.where({ id: 1 }).updateFirst({ assignee: (person) => person.disconnect() });
    // @ts-expect-error assignee is a relation of the variants, not of Task
    tasks.where({ id: 1 }).updateFirst({ assignee: (person) => person.connect({ id: 1 }) });
  });
});
