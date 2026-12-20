import type { Expression } from '@internal/sql-relational-core/expression';
import { describe, expectTypeOf, test } from 'vitest';
import type { Collection } from '../src/collection';
import type { ModelAccessor, ModelCallbackTools, Orderable } from '../src/exports/index';
import type { TestContract } from './helpers';

declare const posts: Collection<TestContract, 'Post'>;
declare const users: Collection<TestContract, 'User'>;
declare const post: ModelAccessor<TestContract, 'Post'>;
declare const user: ModelAccessor<TestContract, 'User'>;
declare const tools: ModelCallbackTools<TestContract, 'Post'>;

type Int = Expression<{ codecId: 'pg/int4@1'; nullable: false }> & Orderable;
type NullableInt = Expression<{ codecId: 'pg/int4@1'; nullable: true }> & Orderable;

describe('numeric operations in fns', () => {
  test('keep the codec and nullability of a non-null field with a number', () => {
    expectTypeOf(tools.fns.add(post.views, 1)).toEqualTypeOf<Int>();
    expectTypeOf(tools.fns.subtract(post.views, 1)).toEqualTypeOf<Int>();
    expectTypeOf(tools.fns.multiply(post.views, 2)).toEqualTypeOf<Int>();
  });

  test('keep the codec of two non-null fields', () => {
    expectTypeOf(tools.fns.add(post.views, post.id)).toEqualTypeOf<Int>();
  });

  test('make the result nullable for a nullable field', () => {
    expectTypeOf(tools.fns.add(user.invitedById, 1)).toEqualTypeOf<NullableInt>();
    expectTypeOf(tools.fns.add(post.views, user.invitedById)).toEqualTypeOf<NullableInt>();
  });

  test('can be ordered by', () => {
    tools.fns.add(post.views, 1).desc();
  });

  test('type divide by the quotient codec', () => {
    expectTypeOf(tools.fns.divide(post.views, 2)).toEqualTypeOf<Int>();
  });

  test('refuse a value of another codec', () => {
    // @ts-expect-error views is an int4 column, so the other operand is a number
    tools.fns.add(post.views, 'one');
  });
});

describe('updateFirst with a numeric operation', () => {
  test('takes fns.add, fns.subtract and fns.multiply on a non-null Int field', () => {
    posts.where({ id: 1 }).updateFirst((p, { fns }) => ({ views: fns.add(p.views, 1) }));
    posts.where({ id: 1 }).updateFirst((p, { fns }) => ({ views: fns.subtract(p.views, 1) }));
    posts.where({ id: 1 }).updateFirst((p, { fns }) => ({ views: fns.multiply(p.views, 2) }));
  });

  test('refuses a nullable result for a non-null field', () => {
    // @ts-expect-error invitedById is nullable, so the sum is too, and id is not
    users.where({ id: 1 }).updateFirst((u, { fns }) => ({ id: fns.add(u.invitedById, 1) }));
  });

  test('takes a nullable result for a nullable field', () => {
    users
      .where({ id: 1 })
      .updateFirst((u, { fns }) => ({ invitedById: fns.add(u.invitedById, 1) }));
  });
});
