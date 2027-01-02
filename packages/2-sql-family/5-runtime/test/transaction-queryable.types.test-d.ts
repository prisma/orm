import type { SqlQueryable } from '@internal/sql-relational-core/ast';
import { expectTypeOf, test } from 'vitest';
import type { TransactionQueryable } from '../src/runtime-transaction';

test('a transaction queryable has every member of a queryable, the optional ones included', () => {
  expectTypeOf<Exclude<keyof SqlQueryable, keyof TransactionQueryable>>().toEqualTypeOf<never>();
});
