import type { AndExpr, AnyExpression, OrExpr } from '@internal/sql-relational-core/ast';
import type { Expression } from '@internal/sql-relational-core/expression';
import { describe, expectTypeOf, test } from 'vitest';
import type { Collection } from '../src/collection';
import { all, and, not, or } from '../src/filters';
import type { Condition, ModelAccessor } from '../src/types';
import type { Contract } from './fixtures/generated/contract';

declare const users: Collection<Contract, 'User'>;
declare const user: ModelAccessor<Contract, 'User', 'public'>;
declare const condition: Condition<Contract>;

type BooleanCondition<N extends boolean> = Expression<{ codecId: 'pg/bool@1'; nullable: N }>;

describe('and, or and not', () => {
  test('of typed conditions are typed conditions, nullable when an operand is', () => {
    expectTypeOf(and(user.id.eq(1), user.name.eq('a'))).toEqualTypeOf<BooleanCondition<false>>();
    expectTypeOf(and(user.id.eq(1), user.invitedById.eq(1))).toEqualTypeOf<
      BooleanCondition<true>
    >();
    expectTypeOf(or(user.id.eq(1), user.name.eq('a'))).toEqualTypeOf<BooleanCondition<false>>();
    expectTypeOf(or(user.invitedById.gt(1), user.id.eq(1))).toEqualTypeOf<BooleanCondition<true>>();
    expectTypeOf(not(user.id.eq(1))).toEqualTypeOf<BooleanCondition<false>>();
    expectTypeOf(not(user.invitedById.eq(1))).toEqualTypeOf<BooleanCondition<true>>();
  });

  test('with a node operand or no operand are nodes', () => {
    expectTypeOf(and(user.id.eq(1), user.posts.some())).toEqualTypeOf<AndExpr>();
    expectTypeOf(or(user.posts.some(), user.id.eq(1))).toEqualTypeOf<OrExpr>();
    expectTypeOf(not(user.posts.some())).toEqualTypeOf<AnyExpression>();
    expectTypeOf(and()).toEqualTypeOf<AndExpr>();
    expectTypeOf(or()).toEqualTypeOf<OrExpr>();
    expectTypeOf(all()).toEqualTypeOf<AnyExpression>();
  });

  test('of a spread of comparisons are a node or a condition, accepted by where', () => {
    users.where((u) => {
      const comparisons = [u.id.eq(1), u.name.eq('a')];
      expectTypeOf(and(...comparisons)).toEqualTypeOf<AndExpr | BooleanCondition<boolean>>();
      expectTypeOf(or(...comparisons)).toEqualTypeOf<OrExpr | BooleanCondition<boolean>>();
      // @ts-expect-error
      and(...comparisons).not();
      return not(and(or(...comparisons), and(...comparisons)));
    });
  });
  test('of operands declared Condition are a node or a condition, accepted by where', () => {
    expectTypeOf(and(...[condition])).toEqualTypeOf<AndExpr | BooleanCondition<boolean>>();
    expectTypeOf(or(condition, condition)).toEqualTypeOf<OrExpr | BooleanCondition<boolean>>();
    expectTypeOf(not(condition)).toEqualTypeOf<AnyExpression | BooleanCondition<boolean>>();
    // @ts-expect-error
    not(condition).kind;
    users.where(() => and(not(condition), or(condition)));
  });
});

describe('where', () => {
  test('accepts a condition of the boolean codec and a node, and rejects another codec', () => {
    users.where((u) => and(u.id.eq(1), u.posts.some()));
    users.where((u) => u.posts.some());
    // @ts-expect-error
    users.where((u) => u.name);
    // @ts-expect-error
    users.where((u) => and(u.name));
  });

  test('accepts a callback annotated as returning Condition of the contract', () => {
    const named = (u: ModelAccessor<Contract, 'User'>): Condition<Contract> => u.name.eq('a');
    users.where(named);
    users.where((u) => u.posts.some((p): Condition<Contract> => p.views.gt(1)));
    users.where((u) => u.posts.every((p): Condition<Contract> => p.views.gt(1)));
    users.where((u) => u.posts.none((p): Condition<Contract> => p.views.gt(1)));
  });
});
