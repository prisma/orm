import type { Collection } from '@internal/sql-orm-client';
import type { Expression } from '@internal/sql-relational-core/expression';
import type { Subquery } from '@internal/sql-relational-core/functions';
import { describe, expectTypeOf, test } from 'vitest';
import type { Contract as NotesContract } from './fixtures/collection-methods/generated/contract';
import type { Contract as TestContract } from './fixtures/generated/contract';

type Condition<N extends boolean> = Expression<{ codecId: 'pg/bool@1'; nullable: N }>;

declare const readings: Collection<NotesContract, 'Reading'>;
declare const users: Collection<TestContract, 'User'>;
declare const maybeId: number | null;
declare const ids: Subquery<{ id: { codecId: 'pg/int4@1'; nullable: false } }>;
declare const inviterIds: Subquery<{ invitedById: { codecId: 'pg/int4@1'; nullable: true } }>;

describe('a condition in the ORM on Postgres', () => {
  test('where takes a boolean column and fns.and takes one as an operand', () => {
    readings.where((r) => r.collectionMethodsTestMarker);
    readings.where((r, { fns }) => fns.and(r.collectionMethodsTestMarker, fns.gt(r.id, 1)));
    // @ts-expect-error an integer column is not a condition
    readings.where((r) => r.id);
  });

  test('is nullable when an operand is', () => {
    users.where((u, { fns }) => {
      expectTypeOf(fns.eq(u.invitedById, null)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.eq(u.id, maybeId)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.ne(u.invitedById, 1)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.gt(u.id, 1)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.lte(u.invitedById, null)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.in(u.id, [1, 2])).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.in(u.id, [1, null])).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.notIn(u.id, [u.invitedById])).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.in(u.id, ids)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.notIn(u.id, inviterIds)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.exists(inviterIds)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.and(fns.gt(u.id, 1), true)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.or(fns.gt(u.id, 1), u.invitedById.eq(1))).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.and(fns.gt(u.id, 1), null)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.or()).toEqualTypeOf<Condition<false>>();
      return fns.gt(u.id, 1);
    });
  });
});
