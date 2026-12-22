import type { AnyExpression } from '@internal/sql-relational-core/ast';
import type { Expression } from '@internal/sql-relational-core/expression';
import type { BindSiteParams } from '@internal/sql-runtime';
import { describe, expectTypeOf, test } from 'vitest';
import type {
  CodecField,
  ComparisonMethods,
  HavingComparisonMethods,
  ModelAccessor,
} from '../src/types';
import type { Contract } from './fixtures/generated/contract';

declare const user: ModelAccessor<Contract, 'User', 'public'>;
declare const post: ModelAccessor<Contract, 'Post', 'public'>;
declare const userTag: ModelAccessor<Contract, 'UserTag', 'public'>;
declare const wideInt: Expression<{ codecId: 'pg/int4@1'; nullable: boolean }>;
declare const lists: BindSiteParams<{
  ids: { codecId: 'pg/int4@1'; many: { elementNullable: false } };
}>;

type BooleanCondition<N extends boolean> = CodecField<Contract, 'pg/bool@1', N>;

describe('a comparison on a field is a field of the boolean codec', () => {
  test('a null check or an equality with null is never nullable', () => {
    expectTypeOf(user.invitedById.isNull()).toEqualTypeOf<BooleanCondition<false>>();
    expectTypeOf(user.invitedById.isNotNull()).toEqualTypeOf<BooleanCondition<false>>();
    expectTypeOf(user.invitedById.eq(null)).toEqualTypeOf<BooleanCondition<false>>();
    expectTypeOf(user.invitedById.neq(null)).toEqualTypeOf<BooleanCondition<false>>();
    // @ts-expect-error
    user.id.eq(null);
  });

  test('eq, neq and like are nullable when the field or the operand is nullable', () => {
    expectTypeOf(user.id.eq(1)).toEqualTypeOf<BooleanCondition<false>>();
    expectTypeOf(user.id.neq(post.views)).toEqualTypeOf<BooleanCondition<false>>();
    expectTypeOf(user.invitedById.eq(1)).toEqualTypeOf<BooleanCondition<true>>();
    expectTypeOf(user.id.neq(user.invitedById)).toEqualTypeOf<BooleanCondition<true>>();
    expectTypeOf(user.id.eq(wideInt)).toEqualTypeOf<BooleanCondition<true>>();
    expectTypeOf(user.name.like('%a%')).toEqualTypeOf<BooleanCondition<false>>();
    expectTypeOf(userTag.note.like('%a%')).toEqualTypeOf<BooleanCondition<true>>();
  });

  test('an order or membership test is nullable when the field or an operand is nullable', () => {
    expectTypeOf(post.views.gt(1)).toEqualTypeOf<BooleanCondition<false>>();
    expectTypeOf(post.views.lte(user.id)).toEqualTypeOf<BooleanCondition<false>>();
    expectTypeOf(user.invitedById.gte(1)).toEqualTypeOf<BooleanCondition<true>>();
    expectTypeOf(post.views.lt(user.invitedById)).toEqualTypeOf<BooleanCondition<true>>();
    expectTypeOf(post.views.in([1, 2])).toEqualTypeOf<BooleanCondition<false>>();
    expectTypeOf(user.invitedById.notIn([1])).toEqualTypeOf<BooleanCondition<true>>();
    expectTypeOf(post.views.in(lists.ids)).toEqualTypeOf<BooleanCondition<false>>();
    expectTypeOf(user.invitedById.notIn(lists.ids)).toEqualTypeOf<BooleanCondition<true>>();
  });

  test('ComparisonMethods without a contract returns nodes', () => {
    type Methods = ComparisonMethods<number, 'equality' | 'order', 'pg/int4@1'>;
    expectTypeOf<ReturnType<Methods['eq']>>().toEqualTypeOf<AnyExpression>();
    expectTypeOf<ReturnType<Methods['gt']>>().toEqualTypeOf<AnyExpression>();
    expectTypeOf<ReturnType<Methods['isNull']>>().toEqualTypeOf<AnyExpression>();
  });
});

describe('a comparison on a condition is a field of the boolean codec', () => {
  test('a null check of a condition is never nullable, an equality has the condition nullability', () => {
    expectTypeOf(post.views.gt(10).isNull()).toEqualTypeOf<BooleanCondition<false>>();
    expectTypeOf(user.invitedById.gt(1).isNull()).toEqualTypeOf<BooleanCondition<false>>();
    expectTypeOf(post.views.gt(10).eq(true)).toEqualTypeOf<BooleanCondition<false>>();
    expectTypeOf(user.invitedById.gt(1).eq(true)).toEqualTypeOf<BooleanCondition<true>>();
  });
});

describe('a relation filter and a comparison in having are still nodes', () => {
  test('some returns a node', () => {
    expectTypeOf(user.posts.some()).toEqualTypeOf<AnyExpression>();
  });

  test('a comparison of having returns a node', () => {
    expectTypeOf<
      ReturnType<HavingComparisonMethods<number>['gt']>
    >().toEqualTypeOf<AnyExpression>();
  });
});
