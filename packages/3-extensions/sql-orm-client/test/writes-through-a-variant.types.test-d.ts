import { describe, expectTypeOf, test } from 'vitest';
import { Collection } from '../src/collection';
import type { CollectionRowOf } from '../src/collection-types';
import type { MutationCreateInput } from '../src/types';
import type { Contract } from './fixtures/polymorphism/generated/contract';

declare const tasks: Collection<Contract, 'Task'>;
declare const people: Collection<Contract, 'Person'>;
declare const untyped: ReturnType<typeof JSON.parse>;
declare const variantValue: 'bug' | 'feature';

const bugs = tasks.variant('bug');
const features = tasks.variant('feature');

describe('a create on a polymorphic base without variant()', () => {
  test('is refused by every method that writes new rows', () => {
    // @ts-expect-error needs variant()
    tasks.create({ title: 'Export', type: 'feature' });
    // @ts-expect-error needs variant()
    tasks.create({ title: 'Export' });
    // @ts-expect-error needs variant()
    tasks.create({ title: 'Export', comments: (comments) => comments.create({ body: 'Seen' }) });
    // @ts-expect-error needs variant()
    tasks.createAll([{ title: 'Export', type: 'feature' }]);
    // @ts-expect-error needs variant()
    tasks.createAll([]);
    // @ts-expect-error needs variant()
    tasks.createAndCount([{ title: 'Export', type: 'feature' }]);
    // @ts-expect-error needs variant()
    tasks.upsert({ create: { title: 'Export', type: 'feature' }, update: { title: 'Export' } });
  });

  test('is refused for data typed any, and after chained calls', () => {
    // @ts-expect-error needs variant()
    tasks.create(untyped);
    // @ts-expect-error needs variant()
    tasks.createAll(untyped);
    // @ts-expect-error needs variant()
    tasks.createAndCount(untyped);
    // @ts-expect-error needs variant()
    tasks.upsert(untyped);
    // @ts-expect-error needs variant()
    tasks.where({ id: 1 }).select('id').create(untyped);
  });

  test('is refused in a custom collection class', () => {
    class TaskCollection extends Collection<Contract, 'Task'> {
      report(title: string) {
        // @ts-expect-error needs variant()
        return this.create({ title });
      }

      reportBug(title: string) {
        return this.variant('bug').create({ title, severity: 'high' });
      }
    }
    expectTypeOf<TaskCollection['reportBug']>().returns.resolves.toEqualTypeOf<
      CollectionRowOf<typeof bugs>
    >();
  });

  test('is refused in a nested create, for data typed any too', () => {
    const project: MutationCreateInput<Contract, 'Project'> = {
      name: 'Launch',
      // @ts-expect-error needs variant()
      tasks: (related) => related.create({ title: 'Export', type: 'feature' }),
    };
    const comment: MutationCreateInput<Contract, 'TaskComment'> = {
      body: 'Nice',
      // @ts-expect-error needs variant()
      task: (related) => related.create(untyped),
    };
    expectTypeOf([project, comment]).toExtend<readonly unknown[]>();
  });
});

describe('a create on a variant', () => {
  test('needs each required own field, in the base table or in its own', () => {
    // @ts-expect-error severity is required
    bugs.create({ title: 'Crash' });
    // @ts-expect-error severity is not nullable
    bugs.create({ title: 'Crash', severity: null });
    // @ts-expect-error severity is required
    bugs.create({ title: 'Crash', comments: (comments) => comments.create({ body: 'Seen' }) });
    // @ts-expect-error severity is required
    bugs.createAll([{ title: 'Crash' }]);
    // @ts-expect-error severity is required
    bugs.createAndCount([{ title: 'Crash' }]);
    // @ts-expect-error severity is required
    bugs.upsert({ create: { title: 'Crash' }, update: { title: 'Crash' } });
    // @ts-expect-error priority is required
    features.create({ title: 'Export' });

    const project: MutationCreateInput<Contract, 'Project'> = {
      name: 'Launch',
      // @ts-expect-error severity is required
      tasks: (related) => related.variant('bug').create({ title: 'Crash' }),
    };
    expectTypeOf(project).toExtend<object>();
  });

  test('takes the row with its required own fields, with and without a relation callback', () => {
    bugs.create({ title: 'Crash', severity: 'high' });
    bugs.create({ title: 'Crash', severity: 'high', assigneeId: 1 });
    bugs.create({
      title: 'Crash',
      severity: 'high',
      comments: (comments) => comments.create({ body: 'Seen' }),
    });
    bugs.createAll([{ title: 'Crash', severity: 'high' }]);
    features.create({ title: 'Export', priority: 1 });
  });

  test('refuses the discriminator and another variant’s field beside a relation callback', () => {
    bugs.create({
      title: 'Crash',
      severity: 'high',
      // @ts-expect-error the variant sets the discriminator
      type: 'bug',
      comments: (comments) => comments.create({ body: 'Seen' }),
    });
    bugs.create({
      title: 'Crash',
      severity: 'high',
      // @ts-expect-error priority is a field of Feature
      priority: 1,
      comments: (comments) => comments.create({ body: 'Seen' }),
    });
  });

  test('takes the row of one of a union of variants', () => {
    tasks.variant(variantValue).create({ title: 'Crash', severity: 'high' });
    // @ts-expect-error neither variant has only a title
    tasks.variant(variantValue).create({ title: 'Crash' });
  });
});

test('a create on a model that is not polymorphic is unchanged', () => {
  people.create({ name: 'Ada' });
  people.createAll([{ name: 'Ada' }]);
  // @ts-expect-error name is required
  people.create({});
});
