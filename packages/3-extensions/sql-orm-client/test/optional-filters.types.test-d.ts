import type { ContractWithTypeMaps } from '@internal/sql-contract/types';
import { expectTypeOf, test } from 'vitest';
import { Collection } from '../src/collection';
import { optionalFilters } from '../src/optional-filters';
import type { orm } from '../src/orm';
import { createChainingOrm } from './collection-chaining-fixture';
import type { Contract, TypeMaps } from './fixtures/generated/contract';
import type { Contract as PolyContract } from './fixtures/polymorphism/generated/contract';
import type { Contract as ScopeNamespaceContract } from './fixtures/scope-namespace/generated/contract';
import type { TestContract } from './helpers';

const { db, plain } = createChainingOrm();
const { Post } = plain;

declare const title: string | undefined;
declare const views: number | undefined;
declare const userId: number | null | undefined;
declare const message: string | undefined;
declare const anything: ReturnType<typeof JSON.parse>;
declare const query: Record<string, string | undefined>;
declare const titleOrViews: { title: string } | { views: number | undefined };
declare const titleOrBogus: { title: string } | { bogus: number };
declare const swappedTypes: { title: number } | { views: string };
declare const queryOrTitle: Record<string, string | undefined> | { title: string };
declare const nullOrUndefined: null | undefined;
declare const byNumber: Record<number, string | undefined>;
type JsonbWithoutEquality = ContractWithTypeMaps<
  Contract,
  TypeMaps & { readonly codecTypes: { readonly 'pg/jsonb@1': { readonly traits: never } } }
>;
declare const usersWithoutJsonbEquality: Collection<JsonbWithoutEquality, 'User'>;
declare const tasks: Collection<PolyContract, 'Task'>;
declare const scopeNamespaceClient: ReturnType<typeof orm<ScopeNamespaceContract>>;

test('accepts values that may be undefined and keeps the type of the receiver', () => {
  expectTypeOf(Post.with(optionalFilters({ title, views }))).toEqualTypeOf<typeof Post>();
  expectTypeOf(Post.with(optionalFilters({ title: 'a', userId }))).toEqualTypeOf<typeof Post>();
  expectTypeOf(Post.with(optionalFilters({}))).toEqualTypeOf<typeof Post>();
});

test('refuses a field the model does not have', () => {
  // @ts-expect-error bogus is not a field of Post
  Post.with(optionalFilters({ title, bogus: 1 }));
  // @ts-expect-error name is a field of User, not of Post
  Post.with(optionalFilters({ name: title }));
  // @ts-expect-error 1 is not a field of Post
  Post.with(optionalFilters({ 1: title }));
});

test('checks each member of a union of objects', () => {
  expectTypeOf(Post.with(optionalFilters(titleOrViews))).toEqualTypeOf<typeof Post>();
  // @ts-expect-error bogus is not a field of Post
  Post.with(optionalFilters(titleOrBogus));
  // @ts-expect-error title is a string and views a number
  Post.with(optionalFilters(swappedTypes));
  // @ts-expect-error one member has an index signature
  Post.with(optionalFilters(queryOrTitle));
});

test('refuses a value of the wrong type', () => {
  // @ts-expect-error views is a number
  Post.with(optionalFilters({ views: title }));
  // @ts-expect-error title is a string
  Post.with(optionalFilters({ title: views }));
});

test('a value typed any does not turn the result into any', () => {
  expectTypeOf(Post.with(optionalFilters({ title: anything }))).toEqualTypeOf<typeof Post>();
});

test('refuses an object whose keys are not named, which would let the caller pick the fields', () => {
  // @ts-expect-error an object typed any
  Post.with(optionalFilters(anything));
  // @ts-expect-error a string index signature, as a request's query has
  Post.with(optionalFilters(query));
  // @ts-expect-error a number index signature
  Post.with(optionalFilters(byNumber));
});

test('refuses a field that cannot be compared for equality', () => {
  usersWithoutJsonbEquality.with(optionalFilters({ name: title }));
  usersWithoutJsonbEquality.with(optionalFilters({ address: null }));
  usersWithoutJsonbEquality.with(optionalFilters({ address: undefined }));
  usersWithoutJsonbEquality.with(optionalFilters({ address: nullOrUndefined }));
  // @ts-expect-error the codec of address has no equality
  usersWithoutJsonbEquality.with(optionalFilters({ address: { city: title } }));
});

test('refuses the result outside with', () => {
  // @ts-expect-error where passes a model accessor, not a collection
  Post.where(optionalFilters({ title }));
  // @ts-expect-error first passes a model accessor, not a collection
  Post.first(optionalFilters({ title }));
});

test('a bulk write after only optionalFilters is refused', () => {
  // @ts-expect-error the filter may have been skipped
  Post.with(optionalFilters({ title })).deleteAll();
  // @ts-expect-error the filter may have been skipped
  Post.with(optionalFilters({ title })).updateAll({ views: 1 });
  Post.where({ userId: 1 }).with(optionalFilters({ title })).deleteAll();
});

test('works on a custom collection class', () => {
  const posts = db.Post.with(optionalFilters({ title, views }));
  expectTypeOf(posts).toEqualTypeOf<typeof db.Post>();
  expectTypeOf(posts.published).toBeFunction();
  // @ts-expect-error bogus is not a field of Post
  db.Post.with(optionalFilters({ bogus: title }));
});

test('works after include, select and variant', () => {
  const included = Post.include('author');
  expectTypeOf(included.with(optionalFilters({ title }))).toEqualTypeOf<typeof included>();
  Post.include('comments', (comments) => comments.with(optionalFilters({ body: title })));
  // @ts-expect-error title is a field of Post, not of Comment
  Post.include('comments', (comments) => comments.with(optionalFilters({ title })));
  const selected = Post.select('id', 'title');
  expectTypeOf(selected.with(optionalFilters({ views }))).toEqualTypeOf<typeof selected>();
  const bugs = tasks.variant('bug');
  expectTypeOf(bugs.with(optionalFilters({ title }))).toEqualTypeOf<typeof bugs>();
  expectTypeOf(bugs.with(optionalFilters({ severity: title }))).toEqualTypeOf<typeof bugs>();
  // @ts-expect-error priority is a field of Feature
  bugs.with(optionalFilters({ priority: 1 }));
  // @ts-expect-error bogus is not a field of Task
  bugs.with(optionalFilters({ bogus: title }));
});

test('takes the fields of the variant a collection is narrowed to', () => {
  const bugs = tasks.variant('bug');
  const features = tasks.variant('feature');
  expectTypeOf(bugs.with(optionalFilters({ severity: title }))).toEqualTypeOf<typeof bugs>();
  expectTypeOf(features.with(optionalFilters({ priority: views, title }))).toEqualTypeOf<
    typeof features
  >();
  // @ts-expect-error priority is a number
  features.with(optionalFilters({ priority: title }));
  // @ts-expect-error priority is a field of Feature
  bugs.with(optionalFilters({ priority: views }));
  // @ts-expect-error severity is a field of Bug, and this collection is not narrowed to it
  tasks.with(optionalFilters({ severity: title }));
});

test('works in a named namespace', () => {
  const audits = scopeNamespaceClient.scope.Audit;
  expectTypeOf(audits.with(optionalFilters({ message }))).toEqualTypeOf<typeof audits>();
  // @ts-expect-error title is a field of public.Post, not of scope.Audit
  audits.with(optionalFilters({ title }));
});

class SearchablePostCollection extends Collection<TestContract, 'Post'> {
  titled(title: string | undefined) {
    return this.with(optionalFilters({ title }));
  }

  misspelled(title: string | undefined) {
    return this.with(optionalFilters({ titel: title }));
  }
}

declare const posts: SearchablePostCollection;

test('inside a method of a custom collection class, fields are checked at run time only', () => {
  // TypeScript cannot resolve the check for `this`, a type parameter, so `misspelled` compiles; the function optionalFilters returns refuses `titel` when it runs. A check that refuses it also widened the result of `titled` to `object | SearchablePostCollection`.
  expectTypeOf(posts.titled(title)).toEqualTypeOf<SearchablePostCollection>();
  expectTypeOf(posts.misspelled(title)).toEqualTypeOf<SearchablePostCollection>();
});
