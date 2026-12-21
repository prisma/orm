import { expectTypeOf, test } from 'vitest';
import { Collection } from '../src/collection';
import type { Filtered } from '../src/collection-types';
import { orm } from '../src/orm';
import type { ShorthandWhereFilter } from '../src/types';
import { createChainingOrm } from './collection-chaining-fixture';
import { createMockRuntime, getTestContext, type TestContract } from './helpers';

const { plain } = createChainingOrm();
const { Post, User } = plain;

declare const flag: boolean;
declare const title: string | undefined;
declare const knownTitle: string;
declare const listOfFilters: { title: string | undefined }[];
declare const optionalTitle: { title?: string };
declare const optionalOrUndefinedTitle: { id: number; title?: string | undefined };
declare const titleOrUndefined: { title: string | undefined };
declare const inferred: { title: string; extra: number };
declare const maybeFilter: ShorthandWhereFilter<TestContract, 'public', 'Post'> | undefined;
const anything = JSON.parse('null');

class TitledPostCollection extends Collection<TestContract, 'Post'> {
  titled(title: string) {
    return this.where({ title });
  }

  maybeTitled(title: string | undefined) {
    // @ts-expect-error title may be undefined
    return this.where({ title });
  }

  matching(filter: ShorthandWhereFilter<TestContract, 'public', 'Post'>) {
    return this.where(filter);
  }

  firstTitled(title: string | undefined) {
    // @ts-expect-error title may be undefined
    return this.first({ title });
  }

  titledWithAuthor(title: string | undefined) {
    // @ts-expect-error title may be undefined
    return this.include('author').where({ title });
  }
}

const posts = orm({
  runtime: createMockRuntime(),
  context: getTestContext(),
  collections: { Post: TitledPostCollection },
}).public.Post;

test('where refuses a value that may be undefined', () => {
  // @ts-expect-error title may be undefined
  Post.where({ title });
  // @ts-expect-error title is undefined
  Post.where({ title: undefined });
  // @ts-expect-error the title key always exists and may be undefined
  Post.where(titleOrUndefined);
  // @ts-expect-error views may be undefined
  Post.where({ title: knownTitle, views: undefined });
  // @ts-expect-error title may be undefined in one branch
  Post.where(flag ? { title } : { id: 1 });
  // @ts-expect-error title may be undefined in one branch
  Post.where(flag ? { title } : {});
});

test('where accepts a value that is known, null, an expression or a key that may be missing', () => {
  expectTypeOf(Post.where({ title: knownTitle })).toEqualTypeOf<Filtered<typeof Post>>();
  Post.where({ title: null });
  Post.where({ title: flag ? knownTitle : null });
  Post.where((p) => p.title.eq(knownTitle));
  Post.where({});
  Post.where(optionalTitle);
  Post.where({ id: 1, ...optionalTitle });
  Post.where(optionalOrUndefinedTitle);
  Post.where(inferred);
  Post.where({ title: anything });
  Post.where(flag ? { title: knownTitle } : {});
  Post.where(flag ? { title: knownTitle } : { id: 1 });
  Post.where({ ...(title !== undefined && { title }) });
  if (title !== undefined) Post.where({ title });

  const annotated: ShorthandWhereFilter<TestContract, 'public', 'Post'> = {};
  if (title) annotated.title = title;
  Post.where(annotated);
});

test('where still refuses a wrong value, an unknown field and a value that is not an object', () => {
  // @ts-expect-error title is text
  Post.where({ title: 1 });
  // @ts-expect-error Post has no such field
  Post.where({ nope: 1 });
  // @ts-expect-error Post has no such field
  Post.where({ title: knownTitle, nope: 1 });
  // @ts-expect-error Post has no such field
  Post.where({ ...(flag && { nope: 1 }) });
  // @ts-expect-error not a filter
  Post.where('title');
  // @ts-expect-error not a filter
  Post.where(undefined);
  // @ts-expect-error not a filter
  Post.where(1);
  // @ts-expect-error not a filter
  Post.where(flag);
  // @ts-expect-error not a filter
  Post.where(10n);
  // @ts-expect-error not a filter
  Post.first(flag);
  // @ts-expect-error not a filter
  Post.firstOrThrow(1, () => {});
  // @ts-expect-error not a filter
  Post.prepared.first(true);
  // @ts-expect-error not a filter
  Post.prepared.firstOrThrow(1);
  // @ts-expect-error the callback must return a condition
  Post.where((p) => title && p.title.eq(title));
  // @ts-expect-error the callback must return a condition
  Post.first((p) => title && p.title.eq(title));
  // @ts-expect-error one object, not a list
  Post.where([]);
  // @ts-expect-error one object, not a list
  Post.where(listOfFilters);
  // @ts-expect-error one object, not a list
  Post.first([{ title: knownTitle }]);
  // @ts-expect-error one object, not a list
  User.where((u) => u.posts.some([{ title: knownTitle }]));
  // @ts-expect-error one object, not a list
  Post.orderBy((p) => p.id.asc()).cursor([1]);
});

test('where behaves the same in a custom class and after other methods', () => {
  expectTypeOf(posts.titled('x')).toEqualTypeOf<Filtered<TitledPostCollection>>();
  posts.titled('x').titled('y').deleteAll();
  Post.select('id').where({ title: knownTitle });
  // @ts-expect-error title may be undefined
  Post.select('id').where({ title });
  Post.include('author').where({ title: knownTitle });
  // @ts-expect-error title may be undefined
  Post.include('author').where({ title });
  User.include('posts', (related) => related.where({ title: knownTitle }));
  // @ts-expect-error title may be undefined
  User.include('posts', (related) => related.where({ title }));
});

test('first, firstOrThrow and their prepared forms refuse undefined too', () => {
  Post.first({ title: knownTitle });
  Post.first(undefined, () => {});
  // @ts-expect-error the filter may be undefined
  Post.first(maybeFilter, () => {});
  // @ts-expect-error the filter may be undefined
  Post.firstOrThrow(maybeFilter, () => {});
  // @ts-expect-error the filter may be undefined
  Post.prepared.first(maybeFilter, () => {});
  Post.firstOrThrow(undefined, () => {});
  Post.prepared.first(undefined, () => {});
  // @ts-expect-error the filter may be undefined
  Post.first(maybeFilter);
  // @ts-expect-error the filter may be undefined
  Post.firstOrThrow(maybeFilter);
  // @ts-expect-error the filter may be undefined
  Post.prepared.first(maybeFilter);
  Post.first((p) => p.title.eq(knownTitle));
  Post.first(optionalTitle);
  // @ts-expect-error title may be undefined
  Post.first({ title });
  // @ts-expect-error title may be undefined
  Post.firstOrThrow({ title });
  // @ts-expect-error title may be undefined
  Post.prepared.first({ title });
  // @ts-expect-error title may be undefined
  Post.prepared.firstOrThrow({ title });
});

test('helpers that are generic over the collection, the value or the model', () => {
  function byTitle<C extends typeof Post>(collection: C, value: string) {
    return collection.where({ title: value });
  }
  expectTypeOf(byTitle(Post, 'x')).toEqualTypeOf<Filtered<typeof Post>>();

  function byValue<Title extends string>(value: Title) {
    return Post.where({ title: value });
  }
  byValue('x');

  function matching<Model extends 'Post' | 'User'>(
    collection: Collection<TestContract, Model>,
    filter: ShorthandWhereFilter<TestContract, never, Model>,
  ) {
    return collection.where({}).where(filter);
  }
  matching<'Post'>;
});

test('a comparison method refuses undefined', () => {
  // @ts-expect-error title may be undefined
  Post.where((p) => p.title.eq(title));
  // @ts-expect-error title may be undefined
  Post.where((p) => p.title.neq(title));
  // @ts-expect-error title may be undefined
  Post.where((p) => p.title.gte(title));
  // @ts-expect-error title may be undefined
  Post.where((p) => p.title.ilike(title));
  // @ts-expect-error an element may be undefined
  Post.where((p) => p.title.in([title]));
});

test('a relation filter takes the fields of the related model and refuses undefined', () => {
  User.where((u) => u.posts.some({ title: knownTitle }));
  User.where((u) => u.posts.some((p) => p.title.eq(knownTitle)));
  User.where((u) => u.posts.some());
  User.where((u) => u.posts.none());
  User.orderBy((u) => u.posts.count().desc());
  // @ts-expect-error the predicate may be undefined
  User.where((u) => u.posts.some(undefined));
  // @ts-expect-error the predicate may be undefined
  User.where((u) => u.posts.none(maybeFilter));
  // @ts-expect-error the predicate may be undefined
  User.orderBy((u) => u.posts.count(maybeFilter).desc());
  // @ts-expect-error title may be undefined
  User.where((u) => u.posts.some({ title }));
  // @ts-expect-error title may be undefined
  User.where((u) => u.posts.every({ title }));
  // @ts-expect-error title may be undefined
  User.where((u) => u.posts.none({ title }));
  // @ts-expect-error title may be undefined
  User.orderBy((u) => u.posts.count({ title }).desc());
  // @ts-expect-error Post has no such field
  User.where((u) => u.posts.some({ nope: 1 }));
  // @ts-expect-error title is text
  User.where((u) => u.posts.some({ title: 1 }));
});

test('cursor refuses undefined and a wrong value', () => {
  const ordered = Post.orderBy((p) => p.title.asc());
  ordered.cursor({ title: knownTitle });
  ordered.cursor(optionalTitle);
  // @ts-expect-error title may be undefined
  ordered.cursor({ title });
  // @ts-expect-error title is text
  ordered.cursor({ title: 1 });
});

test('a relation write refuses undefined in where, connect and disconnect', () => {
  const user = User.where({ id: 1 });
  user.updateFirst({ posts: (p) => p.where({ title: knownTitle }).deleteAll() });
  // @ts-expect-error title may be undefined
  user.updateFirst({ posts: (p) => p.where({ title }).deleteAll() });
  // @ts-expect-error id may be undefined
  user.updateFirst({ posts: (p) => p.connect({ id: maybeId }) });
  // @ts-expect-error id may be undefined
  user.updateFirst({ posts: (p) => p.connect([{ id: maybeId }]) });
  // @ts-expect-error id may be undefined
  user.updateFirst({ tags: (t) => t.disconnect([{ id: maybeId }]) });
  // @ts-expect-error id may be undefined
  Post.whereUnique({ id: maybeId });
});
declare const maybeId: number | undefined;
