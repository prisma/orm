import type { ExtractCodecTypes } from '@internal/sql-contract/types';
import type { Expression, ScopeField } from '@internal/sql-relational-core/expression';
import type { Subquery } from '@internal/sql-relational-core/functions';
import { websearchToTsquery } from '@internal/target-postgres/full-text';
import { describe, expectTypeOf, test } from 'vitest';
import type {
  CodecField,
  ModelAccessor,
  ModelCallbackTools,
  Orderable,
  OrmFunctionsOf,
} from '../src/types';
import type { Contract } from './fixtures/generated/contract';

declare const user: ModelAccessor<Contract, 'User', 'public'>;
declare const userTag: ModelAccessor<Contract, 'UserTag', 'public'>;
declare const tools: ModelCallbackTools<Contract, 'User', 'public'>;
declare const rows: Subquery<Record<string, ScopeField>>;
const { fns } = tools;
const q = websearchToTsquery('alice');

type BooleanField<N extends boolean> = CodecField<Contract, 'pg/bool@1', N>;

describe('a condition from fns in an ORM callback is a field of the boolean codec', () => {
  test('eq, gt and in are nullable when an operand is', () => {
    expectTypeOf(fns.eq(user.id, 1)).toEqualTypeOf<BooleanField<false>>();
    expectTypeOf(fns.eq(user.invitedById, 1)).toEqualTypeOf<BooleanField<true>>();
    expectTypeOf(fns.eq(user.invitedById, null)).toEqualTypeOf<BooleanField<false>>();
    expectTypeOf(fns.ne(user.id, 1)).toEqualTypeOf<BooleanField<false>>();
    expectTypeOf(fns.gt(user.id, 1)).toEqualTypeOf<BooleanField<false>>();
    expectTypeOf(fns.lte(user.invitedById, 1)).toEqualTypeOf<BooleanField<true>>();
    expectTypeOf(fns.in(user.id, [1, 2])).toEqualTypeOf<BooleanField<false>>();
    expectTypeOf(fns.notIn(user.invitedById, [1, 2])).toEqualTypeOf<BooleanField<true>>();
  });

  test('exists and notExists are never nullable', () => {
    expectTypeOf(fns.exists(rows)).toEqualTypeOf<BooleanField<false>>();
    expectTypeOf(fns.notExists(rows)).toEqualTypeOf<BooleanField<false>>();
  });

  test('and and or are nullable when an operand is', () => {
    expectTypeOf(fns.and(user.id.eq(1), user.name.eq('a'))).toEqualTypeOf<BooleanField<false>>();
    expectTypeOf(fns.or(user.id.eq(1), user.invitedById.eq(1))).toEqualTypeOf<BooleanField<true>>();
    expectTypeOf(fns.and(user.id.eq(1), user.posts.some())).toEqualTypeOf<BooleanField<true>>();
  });

  test('a registered operation with a boolean result has the nullability it declares', () => {
    expectTypeOf(fns.ilike(user.name, '%a%')).toEqualTypeOf<BooleanField<false>>();
    expectTypeOf(fns.fullTextMatches(userTag.note, q)).toEqualTypeOf<BooleanField<false>>();
  });

  test('a comparison on a condition from fns is a field of the boolean codec', () => {
    expectTypeOf(fns.eq(user.id, 1).eq(false)).toEqualTypeOf<BooleanField<false>>();
    expectTypeOf(fns.and(user.id.eq(1), user.invitedById.eq(1)).isNull()).toEqualTypeOf<
      BooleanField<false>
    >();
  });

  test('fns.raw with the boolean codec is a Boolean field with asc and desc, every other codec as before', () => {
    expectTypeOf(fns.raw`true`.returns('pg/bool@1')).toEqualTypeOf<
      BooleanField<false> & Orderable
    >();
    expectTypeOf(fns.raw`true`.returns({ codecId: 'pg/bool@1', nullable: true })).toEqualTypeOf<
      BooleanField<true> & Orderable
    >();
    expectTypeOf(fns.raw`lower(${user.name})`.returns('pg/text@1')).toEqualTypeOf<
      Expression<{ codecId: 'pg/text@1'; nullable: false }> & Orderable
    >();
    expectTypeOf(fns.raw`true`.returns('pg/bool@1').isNull()).toEqualTypeOf<BooleanField<false>>();
  });
});

type BooleanList = Expression<{ codecId: 'pg/bool@1'; nullable: false; many: true }>;

type ListOperation = {
  readonly flags: {
    readonly self: { readonly codecId: 'pg/text@1' };
    readonly impl: (column: string) => BooleanList;
  };
};

describe('a list of the boolean codec from fns stays a list', () => {
  test('a registered operation that returns a list of the boolean codec keeps its type and gains asc and desc', () => {
    expectTypeOf<
      OrmFunctionsOf<ExtractCodecTypes<Contract>, ListOperation, Contract>['flags']
    >().returns.toEqualTypeOf<BooleanList & Orderable>();
  });
});
