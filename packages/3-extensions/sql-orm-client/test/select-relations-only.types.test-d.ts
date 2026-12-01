import { expectTypeOf, test } from 'vitest';
import type { Collection } from '../src/collection';
import type { CollectionRowOf, CollectionTypeStateOf, RowType } from '../src/collection-types';
import type { TestContract } from './helpers';

declare const users: Collection<TestContract, 'User'>;
declare const posts: Collection<TestContract, 'Post'>;

test('select without scalar fields preserves exact included relation rows', () => {
  const query = users
    .include('posts', (relatedPosts) =>
      relatedPosts.include('author', (author) => author.select('email')).select(),
    )
    .select();
  expectTypeOf<CollectionRowOf<typeof query>>().toEqualTypeOf<{
    posts: { author: { email: string } | null }[];
  }>();
  expectTypeOf<CollectionRowOf<typeof query>>().not.toBeAny();
});

test('relation-only selection preserves scope, unique filtering and ordering facts', () => {
  const selected = users
    .whereUnique({ id: 1 })
    .include('posts', (relatedPosts) => relatedPosts.select('title'))
    .select();
  expectTypeOf(selected.updateOrThrow({ name: 'Ada' })).toEqualTypeOf<
    Promise<{ posts: { title: string }[] }>
  >();
  expectTypeOf<CollectionTypeStateOf<typeof selected>['uniqueFilter']>().toEqualTypeOf<true>();
  const ordered = users
    .where({ name: 'Ada' })
    .orderBy((user) => user.id.asc())
    .include('posts', (relatedPosts) => relatedPosts.select('title'))
    .select();
  expectTypeOf(ordered.cursor({ id: 1 }).all()).not.toBeAny();
  expectTypeOf(ordered.updateAll({ name: 'Bea' })).not.toBeAny();
});

test('generic model fragments can project only included relations', () => {
  function authorOnly<
    Rows extends Pick<typeof posts, 'select' | 'include' | 'modelName' | typeof RowType>,
  >(rows: Rows) {
    return rows.include('author', (author) => author.select('email')).select();
  }
  const selected = authorOnly(posts);
  expectTypeOf<CollectionRowOf<typeof selected>>().toEqualTypeOf<{
    author: { email: string } | null;
  }>();
  const withComments = authorOnly(posts.include('comments', (comments) => comments.select('body')));
  expectTypeOf<CollectionRowOf<typeof withComments>>().toEqualTypeOf<{
    author: { email: string } | null;
    comments: { body: string }[];
  }>();
});

test('an empty root projection remains unavailable', () => {
  // @ts-expect-error select without scalar fields requires an existing include
  users.select();
  // @ts-expect-error selecting scalars does not establish an included relation
  users.select('id').select();
  const relations = users.include('posts').select();
  // @ts-expect-error projection alone does not establish a mutation filter
  relations.deleteAll();
});
