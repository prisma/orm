import type { Collection } from '@internal/sql-orm-client';
import type { Expression } from '@internal/sql-relational-core/expression';
import type { Subquery } from '@internal/sql-relational-core/functions';
import { describe, expectTypeOf, test } from 'vitest';
import type { Contract } from './fixtures/boolean-sqlite/generated/contract';

type Condition<N extends boolean> = Expression<{ codecId: 'sqlite/boolean@1'; nullable: N }>;

declare const accounts: Collection<Contract, 'Account'>;
declare const maybeId: number | null;
declare const ids: Subquery<{ id: { codecId: 'sqlite/integer@1'; nullable: false } }>;
declare const admins: Subquery<{ admin: { codecId: 'sqlite/boolean@1'; nullable: true } }>;

describe('a SQLite Boolean field', () => {
  test('reads as a boolean', () => {
    const rows = accounts.select('active', 'admin').all();
    type Row = Awaited<typeof rows>[number];
    expectTypeOf<Row['active']>().toEqualTypeOf<boolean>();
    expectTypeOf<Row['admin']>().toEqualTypeOf<boolean | null>();
  });

  test('is filtered by equality and is not ordered', () => {
    accounts.where((account) => account.active.eq(true));
    accounts.where((account) => account.admin.neq(false));
    // @ts-expect-error a boolean is not ordered
    accounts.where((account) => account.active.gt(false));
  });

  test('needs no value on create, because it has a default', () => {
    accounts.create({ id: 1 });
  });

  test('is a condition in where and in fns.and', () => {
    accounts.where((account) => account.active);
    accounts.where((account, { fns }) => fns.and(account.active, fns.gt(account.id, 1)));
    // @ts-expect-error an integer column is not a condition
    accounts.where((account) => account.id);
  });

  test('makes a condition from fns that is nullable when an operand is', () => {
    accounts.where((a, { fns }) => {
      expectTypeOf(fns.eq(a.admin, null)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.eq(a.id, maybeId)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.ne(a.admin, true)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.gt(a.id, 1)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.lte(a.admin, null)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.in(a.id, [1, 2])).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.in(a.id, [1, null])).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.notIn(a.active, [a.admin])).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.in(a.id, ids)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.notIn(a.active, admins)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.exists(admins)).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.and(a.active, fns.gt(a.id, 1))).toEqualTypeOf<Condition<false>>();
      expectTypeOf(fns.or(a.active, a.admin)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.and(a.active, a.admin.eq(true))).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.and(a.active, null)).toEqualTypeOf<Condition<true>>();
      expectTypeOf(fns.or()).toEqualTypeOf<Condition<false>>();
      return a.active;
    });
  });
});
