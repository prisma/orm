import type { IsolationLevel } from '@internal/postgres/runtime';
import { expectTypeOf, test } from 'vitest';
import type { RoleBoundDb, SupabaseOptions } from '../src/exports/runtime';
import type { Contract } from './fixtures/example-app/contract';

test('takes the PostgreSQL isolation levels for factory and callback options', () => {
  expectTypeOf<{ isolationLevel: typeof IsolationLevel.Serializable }>().toExtend<
    NonNullable<SupabaseOptions<Contract>['transactionOptions']>
  >();
  expectTypeOf<{ isolationLevel: typeof IsolationLevel.ReadCommitted }>().toExtend<
    NonNullable<Parameters<RoleBoundDb<Contract>['transaction']>[1]>
  >();
  expectTypeOf<{ isolationLevel: 'Serializable' }>().toExtend<
    NonNullable<Parameters<RoleBoundDb<Contract>['transaction']>[1]>
  >();
});
