import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import { expectTypeOf, test } from 'vitest';
import { Collection } from '../src/collection';
import { orm } from '../src/orm';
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
  // @ts-expect-error a class is registered on the base model; a variant model's collection is its base narrowed to the variant
  orm({ runtime, context, collections: { Bug: BugCollection } });
  // @ts-expect-error a variant model in another hierarchy is refused the same way
  orm({ runtime, context, collections: { Task: TaskCollection, Admin: BugCollection } });
});
