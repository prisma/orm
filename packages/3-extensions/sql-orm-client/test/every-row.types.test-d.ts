import { expectTypeOf, test } from 'vitest';
import { Collection } from '../src/collection';
import type { Filtered, Ordered } from '../src/collection-types';
import type { PostCollection } from './collection-chaining-fixture';
import type { TestContract } from './helpers';

declare const Post: Collection<TestContract, 'Post'>;
declare const posts: PostCollection;
declare const flag: boolean;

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
  // @ts-expect-error everyRow was called before
  Post.everyRow().everyRow();
});

test('a conditional between a filter and everyRow unlocks the writes', () => {
  (flag ? Post.where({ id: 1 }) : Post.everyRow()).deleteAll();
  // @ts-expect-error one branch has no filter
  (flag ? Post.where({ id: 1 }) : Post).deleteAll();
});
