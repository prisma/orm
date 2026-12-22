import {
  and,
  type CodecField,
  type Collection,
  type Condition,
  type ModelAccessor,
  not,
} from '@internal/sql-orm-client';
import { describe, expectTypeOf, test } from 'vitest';
import type { Contract } from './fixtures/boolean-sqlite/generated/contract';

declare const accounts: Collection<Contract, 'Account'>;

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

  test('is a condition in where and in fns.and, which is nullable with a filter operand', () => {
    accounts.where((account, { fns }) => {
      expectTypeOf(account.id.eq(1)).toEqualTypeOf<
        CodecField<Contract, 'sqlite/boolean@1', false>
      >();
      expectTypeOf(fns.and(account.active, fns.gt(account.id, 1))).toEqualTypeOf<
        CodecField<Contract, 'sqlite/boolean@1', false>
      >();
      expectTypeOf(fns.eq(account.id, 1)).toEqualTypeOf<
        CodecField<Contract, 'sqlite/boolean@1', false>
      >();
      const condition = fns.and(account.active, account.memberships.some());
      expectTypeOf(condition).toEqualTypeOf<CodecField<Contract, 'sqlite/boolean@1', true>>();
      return condition;
    });
    accounts.where((account) => account.active);
    accounts.where((account) => account.memberships.some());
    // @ts-expect-error
    accounts.where((account) => account.id);
  });

  test('takes a condition from fns as its value in updateAll when the nullability fits', () => {
    const matching = accounts.where((account) => account.id.gt(0));
    matching.updateAll((account, { fns }) => ({
      active: fns.gt(account.id, 1),
      admin: fns.and(account.active, account.id.eq(1)),
    }));
    // @ts-expect-error active is not nullable, and a node operand makes the result nullable
    matching.updateAll((account, { fns }) => ({
      active: fns.and(account.active, account.memberships.some()),
    }));
  });

  test('takes a field comparison as the value of a Boolean field in updateAll when the nullability fits', () => {
    const matching = accounts.where({ id: 1 });
    matching.updateAll((a) => ({ active: a.id.gt(1), admin: a.admin.eq(true) }));
    matching.updateAll((a) => ({ active: and(a.id.gt(1), not(a.active)) }));
    // @ts-expect-error
    matching.updateAll((a) => ({ active: a.admin.eq(true) }));
    // @ts-expect-error
    matching.updateAll((a) => ({ active: a.active.eq(a.admin) }));
  });

  test('accepts a callback typed as returning Condition in where and in a relation filter', () => {
    const byId = (a: ModelAccessor<Contract, 'Account'>): Condition<Contract> => and(a.id.eq(1));
    accounts.where(byId);
    accounts.where((a) => a.memberships.some((m): Condition<Contract> => m.accountId.eq(1)));
    accounts.where((a) => a.memberships.every((m): Condition<Contract> => m.accountId.eq(1)));
    accounts.where((a) => a.memberships.none((m): Condition<Contract> => m.accountId.eq(1)));
  });
});
