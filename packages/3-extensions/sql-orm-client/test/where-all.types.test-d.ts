import { expectTypeOf, test } from 'vitest';
import { Collection } from '../src/collection';
import type { Filtered, HasWhere, Ordered } from '../src/collection-types';
import { all } from '../src/filters';
import type { PostCollection } from './collection-chaining-fixture';
import type { Contract as PolyContract } from './fixtures/polymorphism/generated/contract';
import type { TestContract } from './helpers';

declare const Post: Collection<TestContract, 'Post'>;
declare const posts: PostCollection;
declare const flag: boolean;
declare const title: string | undefined;
declare const tasks: Collection<PolyContract, 'Task'>;

class SweptPostCollection extends Collection<TestContract, 'Post'> {
  deleteEveryRow() {
    return this.where(all()).deleteAll();
  }
}

test('where(all()) unlocks the writes that need a filter and keeps the class', () => {
  expectTypeOf(posts.where(all())).toEqualTypeOf<Filtered<PostCollection>>();
  posts.where(all()).deleteAll();
  expectTypeOf(posts.recent().where(all())).toEqualTypeOf<Filtered<Ordered<PostCollection>>>();
  Post.include('author').where(all()).deleteAll();
  Post.where(() => all()).deleteAll();
  expectTypeOf<SweptPostCollection['deleteEveryRow']>().not.toBeAny();
});

test('where(all()) is allowed after a filter and after variant, and narrows nothing', () => {
  Post.where({ id: 1 }).where(all()).deleteAll();
  tasks.variant('bug').where(all()).deleteAll();
  Post.where(all()).where(all()).deleteAll();
});

test('a write with no filter names where(all()) in its error', () => {
  // @ts-expect-error the collection has no filter
  Post.deleteAll();
  // @ts-expect-error the collection has no filter
  Post.select('id').updateAll({ title: 'x' });
});

test('every collection known to be filtered satisfies HasWhere, also one from select; a variant alone does not', () => {
  function accept<C extends HasWhere>(collection: C): C {
    return collection;
  }
  accept(Post.where({ id: 1 }));
  accept(Post.where(all()));
  accept(Post.where({ id: 1 }).select('id'));
  accept(tasks.variant('bug').where(all()));
  // @ts-expect-error a variant is not a filter
  accept(tasks.variant('bug'));
  // @ts-expect-error the collection may have no filter
  accept(Post);
  // @ts-expect-error the collection may have no filter
  accept(Post.select('id'));
});

test('where(all()) is a starting point that later calls narrow', () => {
  expectTypeOf(Post.where(all()).with((q) => title && q.where({ title }))).toEqualTypeOf<
    Filtered<typeof Post>
  >();
  Post.where(all())
    .with((q) => title && q.where({ title }))
    .deleteAll();
});

test('a conditional between a filter and where(all()) unlocks the writes', () => {
  (flag ? Post.where({ id: 1 }) : Post.where(all())).deleteAll();
  // @ts-expect-error one branch has no filter
  (flag ? Post.where({ id: 1 }) : Post).deleteAll();
});
