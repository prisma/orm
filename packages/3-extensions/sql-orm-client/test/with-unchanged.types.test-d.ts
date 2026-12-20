import { expectTypeOf, test } from 'vitest';
import { Collection } from '../src/collection';
import type { CollectionRowOf, Filtered } from '../src/collection-types';
import { orm } from '../src/orm';
import { createChainingOrm } from './collection-chaining-fixture';
import type { Contract as PolyContract } from './fixtures/polymorphism/generated/contract';
import { createMockRuntime, getTestContext, type TestContract } from './helpers';

const { plain } = createChainingOrm();
const { Post, User } = plain;
type PlainPost = typeof Post;

declare const flag: boolean;
declare const title: string | undefined;
declare const views: number | undefined;
declare const bigViews: bigint | undefined;
declare const optionalFlag: boolean | undefined;
declare const nullableTitle: string | null;
declare const user: { isAdmin: boolean } | undefined;
declare const tasks: Collection<PolyContract, 'Task'>;

class SearchablePostCollection extends Collection<TestContract, 'Post'> {
  published() {
    return this.where((p) => p.views.gte(100));
  }

  titled(title: string | undefined) {
    return this.with((posts) => title && posts.where({ title }));
  }

  titledWithClassMethods(title: string | undefined) {
    return this.titled(title)
      .with((posts) => title && posts.published())
      .published();
  }

  filteredWith() {
    return this.with((posts) => posts.published());
  }
}

const posts = orm({
  runtime: createMockRuntime(),
  context: getTestContext(),
  collections: { Post: SearchablePostCollection },
}).public.Post;

test('a result that may be empty keeps the type of the receiver', () => {
  expectTypeOf(Post.with((q) => title && q.where({ title }))).toEqualTypeOf<PlainPost>();
  expectTypeOf(Post.with((q) => flag && q.where({ id: 1 }))).toEqualTypeOf<PlainPost>();
  expectTypeOf(Post.with((q) => nullableTitle && q.where({ id: 1 }))).toEqualTypeOf<PlainPost>();
  expectTypeOf(
    Post.with((q) => (title ? q.where({ title }) : undefined)),
  ).toEqualTypeOf<PlainPost>();
  expectTypeOf(Post.with((q) => (flag ? q.where({ id: 1 }) : null))).toEqualTypeOf<PlainPost>();
  expectTypeOf(
    Post.with((q) => views !== undefined && q.where({ views })),
  ).toEqualTypeOf<PlainPost>();
  expectTypeOf(
    Post.with((q) => optionalFlag !== undefined && q.where({ id: 1 })),
  ).toEqualTypeOf<PlainPost>();
  // @ts-expect-error the filter may not have been applied
  Post.with((q) => title && q.where({ title })).deleteAll();
});

test('a receiver that is already filtered stays filtered', () => {
  const filtered = Post.where({ id: 1 });
  const maybe = filtered.with((q) => title && q.where({ title }));
  expectTypeOf(maybe).toEqualTypeOf<Filtered<PlainPost>>();
  maybe.deleteAll();
});

test('in a custom class, on this and on its methods', () => {
  expectTypeOf(posts.titled('x')).toEqualTypeOf<SearchablePostCollection>();
  expectTypeOf(posts.titledWithClassMethods('x')).toEqualTypeOf<
    Filtered<SearchablePostCollection>
  >();
  expectTypeOf(posts.filteredWith()).toEqualTypeOf<Filtered<SearchablePostCollection>>();
});

test('a result that is never empty keeps its exact type', async () => {
  expectTypeOf(Post.with((q) => q.where({ id: 1 }))).toEqualTypeOf<Filtered<PlainPost>>();
  expectTypeOf(Post.with((q) => q.first())).toEqualTypeOf(Post.first());
  expectTypeOf(Post.with((q) => q.all())).toEqualTypeOf(Post.all());
  expectTypeOf(Post.with((q) => q.select('id'))).toEqualTypeOf(Post.select('id'));
  expectTypeOf(Post.with(async (q) => (await q.all()).length)).toEqualTypeOf<Promise<number>>();
});

test('a function that returns nothing, or may return a value that hides a filter, is refused', () => {
  // @ts-expect-error the function returns nothing
  Post.with((q) => {
    q.where({ id: 1 });
  });
  // @ts-expect-error 0 would drop the filter
  Post.with((q) => views && q.where({ views }));
  // @ts-expect-error 0n would drop the filter
  Post.with((q) => bigViews && q.where({ id: 1 }));
  // @ts-expect-error false would drop the filter
  Post.with((q) => optionalFlag && q.where({ id: 1 }));
  // @ts-expect-error true is not a collection
  Post.with((q) => flag || q.where({ id: 1 }));
});

test('code that is correct and refused, because the result may be false or undefined', () => {
  // @ts-expect-error write user?.isAdmin === true && ...
  Post.with((q) => user?.isAdmin && q.where({ id: 1 }));
  Post.with((q) => user?.isAdmin === true && q.where({ id: 1 }));
  // @ts-expect-error write title !== undefined && flag && ...
  Post.with((q) => title && flag && q.where({ title }));
  Post.with((q) => title !== undefined && flag && q.where({ title }));
  Post.with((q) => (title && flag ? q.where({ title }) : undefined));
});

test('a conditional select, include, variant or terminal', () => {
  const selected = Post.with((q) => flag && q.select('id'));
  const narrowed = Post.select('id');
  expectTypeOf(selected).toEqualTypeOf<PlainPost | typeof narrowed>();
  const included = Post.with((q) => flag && q.include('author'));
  expectTypeOf(included).toEqualTypeOf<PlainPost>();
  expectTypeOf<CollectionRowOf<typeof included>>().not.toHaveProperty('author');
  const bugs = tasks.variant('bug');
  expectTypeOf(tasks.with((q) => flag && q.variant('bug'))).toEqualTypeOf<
    typeof tasks | typeof bugs
  >();
  expectTypeOf(Post.with((q) => flag && q.first())).toEqualTypeOf<
    PlainPost | ReturnType<typeof firstPost>
  >();
});
const firstPost = () => Post.first();

test('a value typed any does not turn the result into any', () => {
  const body = JSON.parse('{}');
  const searched = Post.with((q) => body.title && q.where({ title: body.title }));
  expectTypeOf(searched).not.toBeAny();
  expectTypeOf(searched).toEqualTypeOf<PlainPost>();
  expectTypeOf(Post.with(() => body)).toEqualTypeOf<PlainPost>();
  // @ts-expect-error the filter may not have been applied
  searched.deleteAll();
});

test('in an include refinement and after select, include and variant', async () => {
  const users = User.include('posts', (related) =>
    related.with((q) => title && q.where({ title })).limit(1),
  );
  expectTypeOf<CollectionRowOf<typeof users>['posts']>().toEqualTypeOf<
    CollectionRowOf<PlainPost>[]
  >();
  const narrowed = Post.select('id');
  expectTypeOf(narrowed.with((q) => title && q.where({ title }))).toEqualTypeOf<typeof narrowed>();
  const included = Post.include('author');
  expectTypeOf(included.with((q) => title && q.where({ title }))).toEqualTypeOf<typeof included>();
  const bugs = tasks.variant('bug');
  expectTypeOf(bugs.with((q) => title && q.where({ title }))).toEqualTypeOf<typeof bugs>();
});

test('in a helper that is generic over the collection', () => {
  function search<C extends PlainPost>(collection: C, term: string | undefined) {
    return collection.with((q) => term && q.where({ title: term }));
  }
  expectTypeOf(search(Post, 'x')).toEqualTypeOf<PlainPost>();
  expectTypeOf(search(posts, 'x')).toEqualTypeOf<SearchablePostCollection>();
});

test('an object with a mutable property inside the callback', () => {
  const mutable: { title?: string } = {};
  const fixed: { readonly title?: string } = {};
  const { title: constant } = mutable;
  Post.with((q) => mutable.title && q.where({ title: mutable.title }));
  // @ts-expect-error TypeScript drops the narrowing of a property inside a nested callback
  Post.with((q) => mutable.title && q.where((p) => p.title.eq(mutable.title)));
  // @ts-expect-error TypeScript drops it for a readonly property too
  Post.with((q) => fixed.title && q.where((p) => p.title.eq(fixed.title)));
  Post.with((q) => fixed.title && q.where({ title: fixed.title }));
  Post.with((q) => constant && q.where((p) => p.title.eq(constant)));
});
