import type { ContractWithTypeMaps, TypeMapsPhantomKey } from '@internal/sql-contract/types';
import type { AndExpr, AnyExpression, OrExpr } from '@internal/sql-relational-core/ast';
import type { Expression } from '@internal/sql-relational-core/expression';
import { describe, expectTypeOf, test } from 'vitest';
import type { Collection } from '../src/collection';
import { all, and, not, or } from '../src/filters';
import type { Condition, ModelAccessor, ModelCallbackTools } from '../src/types';
import type { CodecTypes, Contract, TypeMaps } from './fixtures/generated/contract';
import type { Contract as ValueObjectsContract } from './fixtures/value-objects/generated/contract';

declare const users: Collection<Contract, 'User'>;

type JsonbWithoutEquality = ContractWithTypeMaps<
  Contract,
  TypeMaps & { readonly codecTypes: { readonly 'pg/jsonb@1': { readonly traits: never } } }
>;
declare const usersWithoutJsonbEquality: Collection<JsonbWithoutEquality, 'User'>;

type WithoutTextCodecTypes = Omit<Contract, TypeMapsPhantomKey> & {
  readonly [K in TypeMapsPhantomKey]?: Omit<TypeMaps, 'codecTypes'> & {
    readonly codecTypes: Omit<CodecTypes, 'pg/text@1'>;
  };
};
declare const usersWithoutTextCodecTypes: Collection<WithoutTextCodecTypes, 'User'>;
declare const valueObjectUsers: Collection<ValueObjectsContract, 'User'>;
declare const user: ModelAccessor<Contract, 'User', 'public'>;
declare const post: ModelAccessor<Contract, 'Post', 'public'>;
declare const condition: Condition<Contract>;
declare const tools: ModelCallbackTools<Contract, 'User', 'public'>;
declare const plain: Expression<{ codecId: 'pg/bool@1'; nullable: false }>;
declare const maybe: Expression<{ codecId: 'pg/bool@1'; nullable: true }>;

type BooleanCondition<N extends boolean> = Expression<{ codecId: 'pg/bool@1'; nullable: N }>;

describe('and, or and not', () => {
  test('of Boolean fields are expressions without methods, nullable when an operand is', () => {
    expectTypeOf(and(user.id.eq(1), user.name.eq('a'))).toEqualTypeOf<BooleanCondition<false>>();
    expectTypeOf(and(user.id.eq(1), user.invitedById.eq(1))).toEqualTypeOf<
      BooleanCondition<true>
    >();
    expectTypeOf(or(user.id.eq(1), user.name.eq('a'))).toEqualTypeOf<BooleanCondition<false>>();
    expectTypeOf(or(user.invitedById.gt(1), user.id.eq(1))).toEqualTypeOf<BooleanCondition<true>>();
    expectTypeOf(not(user.id.eq(1))).toEqualTypeOf<BooleanCondition<false>>();
    expectTypeOf(not(user.invitedById.eq(1))).toEqualTypeOf<BooleanCondition<true>>();
  });

  test('of Boolean fields have no method of a field', () => {
    // @ts-expect-error
    not(post.views.gt(10)).isNull();
    // @ts-expect-error
    and(user.id.eq(1), user.name.eq('a')).eq(false);
  });

  test('of conditions from fns and field comparisons are expressions without methods', () => {
    const { fns } = tools;
    expectTypeOf(and(fns.eq(user.id, 1), user.name.eq('a'))).toEqualTypeOf<
      BooleanCondition<false>
    >();
    expectTypeOf(or(user.id.eq(1), fns.eq(user.invitedById, 1))).toEqualTypeOf<
      BooleanCondition<true>
    >();
  });

  test('of a typed operand that is not a field and a field are expressions without methods', () => {
    expectTypeOf(and(plain, user.id.eq(1))).toEqualTypeOf<BooleanCondition<false>>();
    expectTypeOf(or(maybe, user.id.eq(1))).toEqualTypeOf<BooleanCondition<true>>();
  });

  test('of typed operands of which none is a field are expressions without methods', () => {
    expectTypeOf(and(plain, plain)).toEqualTypeOf<BooleanCondition<false>>();
    expectTypeOf(or(plain, maybe)).toEqualTypeOf<BooleanCondition<true>>();
    expectTypeOf(not(maybe)).toEqualTypeOf<BooleanCondition<true>>();
  });

  test('of two integer fields is an integer expression, which where refuses', () => {
    expectTypeOf(and(post.views, post.id)).toEqualTypeOf<
      Expression<{ codecId: 'pg/int4@1'; nullable: false }>
    >();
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

describe('shorthand where', () => {
  test('accepts a value for a field whose codec compares for equality', () => {
    users.where({ id: 1, name: 'a', invitedById: null });
  });

  test('accepts only null for a field whose codec cannot compare for equality', () => {
    users.where({ address: { city: 'Berlin' } });
    usersWithoutJsonbEquality.where({ address: null });
    // @ts-expect-error
    usersWithoutJsonbEquality.where({ address: { city: 'Berlin' } });
  });

  test('accepts only null for a value-object field, whose column codec has equality', () => {
    valueObjectUsers.where({ address: null });
    // @ts-expect-error
    valueObjectUsers.where({ address: { street: 'a', city: 'b', zip: null } });
  });

  test('accepts a value for a field whose codec the types cannot resolve, leaving it to the runtime check', () => {
    usersWithoutTextCodecTypes.where({ name: 'a' });
    // @ts-expect-error
    usersWithoutTextCodecTypes.where({ name: 1 });
  });
});
