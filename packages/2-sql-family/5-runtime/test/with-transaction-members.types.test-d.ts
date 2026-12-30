import { expectTypeOf, test } from 'vitest';
import { type TransactionContext, withTransactionMembers } from '../src/exports/index';

declare const context: TransactionContext;

test('withTransactionMembers adds the members to the context', () => {
  expectTypeOf(withTransactionMembers(context, { greeting: 'hello' })).toEqualTypeOf<
    TransactionContext & { greeting: string }
  >();
});

test('withTransactionMembers refuses a member named invalidated', () => {
  // @ts-expect-error `tx.invalidated` says whether the transaction has ended
  withTransactionMembers(context, { invalidated: false });
});

test('withTransactionMembers accepts members whose names are not known', () => {
  const wrapper = <T extends object>(members: T) => withTransactionMembers(context, members);
  expectTypeOf(wrapper({ greeting: 'hello' }).greeting).toEqualTypeOf<string>();

  const byName: Record<string, unknown> = {};
  withTransactionMembers(context, byName);
});
