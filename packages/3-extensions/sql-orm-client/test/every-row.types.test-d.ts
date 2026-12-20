import { expectTypeOf, test } from 'vitest';
import { Collection } from '../src/collection';
import type { Filtered, HasWhere, Ordered } from '../src/collection-types';
import type { PostCollection } from './collection-chaining-fixture';
import type { Contract as PolyContract } from './fixtures/polymorphism/generated/contract';
import type { TestContract } from './helpers';

declare const Post: Collection<TestContract, 'Post'>;
declare const User: Collection<TestContract, 'User'>;
declare const posts: PostCollection;
declare const flag: boolean;
declare const title: string | undefined;
declare const tasks: Collection<PolyContract, 'Task'>;

class SweptPostCollection extends Collection<TestContract, 'Post'> {
  deleteEveryRow() {
    return this.everyRow().deleteAll();
  }

  filteredEveryRow() {
    // @ts-expect-error the collection already has a filter
    return this.where({ id: 1 }).everyRow();
  }
}

test('everyRow unlocks the writes that need a filter and keeps the class', () => {
  expectTypeOf(posts.everyRow()).toEqualTypeOf<Filtered<PostCollection>>();
  posts.everyRow().deleteAll();
  expectTypeOf(posts.recent().everyRow()).toEqualTypeOf<Filtered<Ordered<PostCollection>>>();
  Post.include('author').everyRow().deleteAll();
  expectTypeOf<SweptPostCollection['deleteEveryRow']>().not.toBeAny();
});

test('everyRow is refused on a collection known to be filtered', () => {
  // @ts-expect-error the collection already has a filter
  Post.where({ id: 1 }).everyRow();
  // @ts-expect-error the collection already has a filter
  Post.whereUnique({ id: 1 }).everyRow();
  User.include('posts', (posts) => {
    // @ts-expect-error a refinement never writes
    posts.everyRow();
    return posts;
  });
  // @ts-expect-error everyRow was called before
  Post.everyRow().everyRow();
});

test('every collection known to be filtered satisfies HasWhere, also one from variant or select', () => {
  function accept<C extends HasWhere>(collection: C): C {
    return collection;
  }
  accept(Post.where({ id: 1 }));
  accept(Post.everyRow());
  accept(Post.where({ id: 1 }).select('id'));
  accept(tasks.variant('bug'));
  // @ts-expect-error the collection may have no filter
  accept(Post);
  // @ts-expect-error the collection may have no filter
  accept(Post.select('id'));
});

test('everyRow is a starting point that later calls narrow', () => {
  expectTypeOf(Post.everyRow().with((q) => title && q.where({ title }))).toEqualTypeOf<
    Filtered<typeof Post>
  >();
  Post.everyRow()
    .with((q) => title && q.where({ title }))
    .deleteAll();
});

test('a conditional between a filter and everyRow unlocks the writes', () => {
  (flag ? Post.where({ id: 1 }) : Post.everyRow()).deleteAll();
  // @ts-expect-error one branch has no filter
  (flag ? Post.where({ id: 1 }) : Post).deleteAll();
});

test('everyRow is refused after variant, which adds a filter', () => {
  // @ts-expect-error variant adds a filter
  tasks.variant('bug').everyRow();
});
