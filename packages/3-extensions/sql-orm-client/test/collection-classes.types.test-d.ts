import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import { expectTypeOf, test } from 'vitest';
import { Collection } from '../src/collection';
import { orm, type VariantCollectionClassesRefused } from '../src/orm';
import type { RuntimeQueryable } from '../src/types';
import type { Contract as PolyContract } from './fixtures/polymorphism/generated/contract';

declare const runtime: RuntimeQueryable;
declare const context: ExecutionContext<PolyContract>;

class TaskCollection extends Collection<PolyContract, 'Task'> {
  open() {
    return this;
  }
}

class BugCollection extends Collection<PolyContract, 'Bug'> {}

test('a class registered for a base model is its collection', () => {
  const db = orm({ runtime, context, collections: { Task: TaskCollection } });
  expectTypeOf(db.public.Task).toEqualTypeOf<TaskCollection>();
});

test('a class registered for a variant model does not compile', () => {
  // @ts-expect-error a variant model takes no class; the class is registered for its base model
  orm({ runtime, context, collections: { Bug: BugCollection } });
  // @ts-expect-error a variant model in another hierarchy is refused the same way
  orm({ runtime, context, collections: { Task: TaskCollection, Admin: BugCollection } });
});

test('the type error names the variant and its base', () => {
  expectTypeOf<VariantCollectionClassesRefused<PolyContract>['Bug']>().toEqualTypeOf<
    "'Bug' is a variant of 'Task': register the collection class for 'Task'" | undefined
  >();
  expectTypeOf<VariantCollectionClassesRefused<PolyContract>['Admin']>().toEqualTypeOf<
    "'Admin' is a variant of 'User': register the collection class for 'User'" | undefined
  >();
});
