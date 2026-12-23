import { describe, expectTypeOf, test } from 'vitest';
import { Collection } from '../src/collection';
import type {
  CollectionRowOf,
  CollectionTypeStateOf,
  Ordered,
  Paged,
} from '../src/collection-types';
import { all } from '../src/filters';
import type { Contract as PolyContract } from './fixtures/polymorphism/generated/contract';

class TaskCollection extends Collection<PolyContract, 'Task'> {
  titled(title: string) {
    return this.where((task) => task.title.eq(title));
  }

  newestFirst() {
    return this.orderBy((task) => task.id.desc());
  }

  bugs() {
    return this.variant('bug');
  }

  features() {
    return this.variant('feature');
  }
}

declare const tasks: TaskCollection;
declare const flag: boolean;

describe('variant', () => {
  test('drops the class methods', () => {
    // @ts-expect-error titled is a TaskCollection method; variant returns the base Collection type
    tasks.variant('bug').titled('x');
  });

  test('keeps the established order', () => {
    const bugs = tasks.newestFirst().variant('bug');
    expectTypeOf<CollectionTypeStateOf<typeof bugs>['hasOrderBy']>().toEqualTypeOf<true>();
    expectTypeOf(bugs.cursor({ id: 1 })).toEqualTypeOf<Paged<typeof bugs>>();
  });

  test('without an order, cursor stays refused', () => {
    // @ts-expect-error cursor needs an orderBy
    tasks.variant('bug').cursor({ id: 1 });
  });

  test('narrows the row to the variant', async () => {
    const bug = await tasks.variant('bug').first();
    expectTypeOf(bug).toEqualTypeOf<{
      id: number;
      title: string;
      projectId: number | null;
      reporterId: number | null;
      pinnedById: number | null;
      severity: string;
      assigneeId: number | null;
      type: 'bug';
    } | null>();
  });

  test('records no filter: a variant names a kind of row, so a write needs where', () => {
    const bugs = tasks.variant('bug');
    expectTypeOf<CollectionTypeStateOf<typeof bugs>['hasWhere']>().toEqualTypeOf<boolean>();
    // @ts-expect-error a variant is not a filter
    bugs.deleteAll();
    // @ts-expect-error a variant is not a filter
    bugs.updateAll({ title: 'x' });
    bugs.where(all()).deleteAll();
    bugs.where({ id: 1 }).updateFirst({ title: 'x' });
    tasks.where({ id: 1 }).variant('bug').deleteAll();
  });

  test('on a union of differently ordered collections, the fallback overload drops the order', () => {
    const either = flag ? tasks.newestFirst() : tasks.titled('x');
    // @ts-expect-error the fallback overload returns the root state, which has no order
    either.variant('bug').cursor({ id: 1 });
  });

  test('is refused once a variant is selected, on either overload', () => {
    // @ts-expect-error a variant is already selected
    tasks.newestFirst().variant('bug').variant('feature');
    const either = flag ? tasks.newestFirst() : tasks.titled('x');
    expectTypeOf(either.variant('bug')).not.toBeNever();
    // @ts-expect-error a variant is already selected on the fallback overload's result
    either.variant('bug').variant('feature');
  });

  test('the class survives cursor', () => {
    expectTypeOf(tasks.newestFirst().cursor({ id: 1 })).toEqualTypeOf<
      Paged<Ordered<TaskCollection>>
    >();
  });
});

describe('create on a variant helper', () => {
  test('takes the variant create input', () => {
    const bugs = tasks.bugs();
    expectTypeOf(bugs.create({ title: 'Crash', severity: 'high' })).resolves.toEqualTypeOf<
      CollectionRowOf<typeof bugs>
    >();
    const features = tasks.features();
    expectTypeOf(
      features.create({ id: 1, title: 'Dark mode', priority: 1 }),
    ).resolves.toEqualTypeOf<CollectionRowOf<typeof features>>();
  });

  test('requires a field the variant requires', () => {
    // @ts-expect-error priority is required on the Feature variant
    tasks.features().create({ id: 1, title: 'Dark mode' });
  });

  test('rejects a field of another variant', () => {
    // @ts-expect-error priority belongs to the Feature variant
    tasks.bugs().create({ title: 'Crash', severity: 'high', priority: 1 });
  });

  test('rejects the discriminator, which the variant sets', () => {
    // @ts-expect-error type is set by the variant, not by the caller
    tasks.bugs().create({ title: 'Crash', severity: 'high', type: 'bug' });
  });
});

describe('a write on a polymorphic base', () => {
  test('returns the variant union, with what include added', async () => {
    type TaskRow = CollectionRowOf<TaskCollection>;
    expectTypeOf<Extract<TaskRow, { type: 'bug' }>['severity']>().toEqualTypeOf<string>();
    const titled = tasks.titled('x');
    expectTypeOf(await titled.updateFirst({ title: 'y' })).toEqualTypeOf<TaskRow | null>();
    expectTypeOf(await titled.deleteAll().toArray()).toEqualTypeOf<TaskRow[]>();
    expectTypeOf<
      Awaited<ReturnType<TaskCollection['updateFirst']>>
    >().toEqualTypeOf<TaskRow | null>();

    const withProject = titled.include('project');
    type TaskWithProjectRow = CollectionRowOf<typeof withProject>;
    expectTypeOf<Extract<TaskWithProjectRow, { type: 'bug' }>>().toHaveProperty('project');
    expectTypeOf<
      Extract<TaskWithProjectRow, { type: 'bug' }>['severity']
    >().toEqualTypeOf<string>();
    expectTypeOf(
      await withProject.updateFirst({ title: 'y' }),
    ).toEqualTypeOf<TaskWithProjectRow | null>();
    expectTypeOf(await withProject.deleteAll().toArray()).toEqualTypeOf<TaskWithProjectRow[]>();
  });
});

describe('update data on a polymorphic model', () => {
  test('rejects the discriminator on a variant and on the base model', () => {
    // @ts-expect-error
    tasks.features().where({ id: 1 }).updateAll({ type: 'bug' });
    // @ts-expect-error
    tasks.where({ id: 1 }).updateAll({ type: 'bug' });
  });
});
