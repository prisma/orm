import type { Contract as AnyContract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { describe, expectTypeOf, test } from 'vitest';
import { Collection } from '../src/collection';
import type { CollectionRowOf } from '../src/collection-types';
import type { MutationCreateInput, RelationMutator, ResolvedCreateInput } from '../src/types';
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
    tasks.createAndCount([{ title: 'Export', type: 'feature' }]);
    // @ts-expect-error needs variant()
    tasks.upsert({ create: { title: 'Export', type: 'feature' }, update: { title: 'Export' } });
  });

  test('is refused after chained calls', () => {
    // @ts-expect-error needs variant()
    tasks.where({ id: 1 }).select('id').create({ title: 'Export' });
  });

  test('compiles for data typed any, which the run-time check refuses', () => {
    tasks.create(untyped);
    tasks.createAll(untyped);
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

  test('is refused in a nested create, one row or an array', () => {
    const project: MutationCreateInput<Contract, 'Project'> = {
      name: 'Launch',
      // @ts-expect-error needs variant()
      tasks: (related) => related.create({ title: 'Export', type: 'feature' }),
    };
    const comment: MutationCreateInput<Contract, 'TaskComment'> = {
      body: 'Nice',
      // @ts-expect-error needs variant()
      task: (related) => related.create([{ title: 'Export', type: 'feature' }]),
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

describe('generic code that creates rows compiles', () => {
  test('in a class whose model is a type parameter', () => {
    class Repository<Model extends 'Person' | 'Project'> extends Collection<Contract, Model> {
      add(row: ResolvedCreateInput<Contract, Model, undefined>) {
        return this.create(row);
      }
    }
    expectTypeOf<Repository<'Person'>['add']>().parameter(0).toExtend<{ name: string }>();
  });

  test('in a function whose model, or whose contract, is a type parameter', () => {
    function add<Model extends 'Person' | 'Project'>(
      collection: Collection<Contract, Model>,
      row: ResolvedCreateInput<Contract, Model, undefined>,
    ) {
      return collection.create(row);
    }
    function seed<C extends AnyContract<SqlStorage>, Model extends string>(
      collection: Collection<C, Model>,
      related: RelationMutator<C, Model>,
      rows: readonly unknown[],
    ) {
      related.create(rows as never);
      collection.createAndCount(rows as never);
      collection.upsert({ create: rows[0] as never, update: {} as never });
      return collection.createAll(rows as never);
    }
    expectTypeOf([add, seed]).toExtend<readonly unknown[]>();
  });
});

type PublicNamespace = Contract['domain']['namespaces']['public'];
type RequiredKey<Model extends 'Task' | 'TaskComment', Field extends string> = Omit<
  PublicNamespace['models'][Model],
  'fields'
> & {
  readonly fields: Omit<PublicNamespace['models'][Model]['fields'], Field> & {
    readonly [K in Field]: {
      readonly nullable: false;
      readonly type: { readonly kind: 'scalar'; readonly codecId: 'pg/int4@1' };
    };
  };
};
type RequiredKeysContract = Omit<Contract, 'domain'> & {
  readonly domain: Omit<Contract['domain'], 'namespaces'> & {
    readonly namespaces: {
      readonly public: Omit<PublicNamespace, 'models'> & {
        readonly models: Omit<PublicNamespace['models'], 'Task' | 'TaskComment'> & {
          readonly Task: RequiredKey<'Task', 'projectId'>;
          readonly TaskComment: RequiredKey<'TaskComment', 'taskId'>;
        };
      };
    };
  };
};

declare const keyedTasks: Collection<RequiredKeysContract, 'Task'>;
declare const keyedComments: Collection<RequiredKeysContract, 'TaskComment'>;

describe('a create of a row with a required foreign key', () => {
  test('through a variant needs the key or a relation callback', () => {
    const bugs = keyedTasks.variant('bug');
    // @ts-expect-error projectId is required
    bugs.create({ title: 'Crash', severity: 'high' });
    // @ts-expect-error projectId is required
    bugs.create({ title: 'Crash', severity: 'high', project: undefined });
    // @ts-expect-error projectId is required
    bugs.createAll([{ title: 'Crash', severity: 'high' }]);
    // @ts-expect-error severity is required
    bugs.create({ title: 'Crash', project: (project) => project.connect({ id: 1 }) });
    bugs.create({ title: 'Crash', severity: 'high', projectId: 1 });
    bugs.create({
      title: 'Crash',
      severity: 'high',
      project: (project) => project.connect({ id: 1 }),
    });
  });

  test('on a model that is not polymorphic needs the key or a relation callback', () => {
    // @ts-expect-error taskId is required
    keyedComments.create({ body: 'Seen' });
    // @ts-expect-error taskId is required
    keyedComments.create({ body: 'Seen', task: undefined });
    keyedComments.create({ body: 'Seen', taskId: 1 });
    keyedComments.create({ body: 'Seen', task: (task) => task.connect({ id: 1 }) });
  });
});

describe('Parameters of create', () => {
  test('take a complete row or a relation callback, on a plain model and on a variant', () => {
    type CommentRow = Parameters<typeof keyedComments.create>[0];
    expectTypeOf<{ body: string; taskId: number }>().toExtend<CommentRow>();
    expectTypeOf<{ body: string }>().not.toExtend<CommentRow>();
    const comment: CommentRow = { body: 'Seen', task: (task) => task.connect({ id: 1 }) };

    const bugs = keyedTasks.variant('bug');
    type BugRow = Parameters<typeof bugs.create>[0];
    expectTypeOf<{ title: string; severity: string; projectId: number }>().toExtend<BugRow>();
    expectTypeOf<{ title: string; projectId: number }>().not.toExtend<BugRow>();
    expectTypeOf<{ title: string; severity: string }>().not.toExtend<BugRow>();
    const bug: BugRow = {
      title: 'Crash',
      severity: 'high',
      project: (project) => project.connect({ id: 1 }),
    };
    expectTypeOf([comment, bug]).toExtend<readonly unknown[]>();
  });
});
