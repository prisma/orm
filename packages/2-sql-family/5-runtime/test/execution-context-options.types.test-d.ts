import type { Contract } from '@internal/contract/types';
import type { RuntimeDriverDescriptor } from '@internal/framework-components/execution';
import type { SqlStorage } from '@internal/sql-contract/types';
import { test } from 'vitest';
import type { SqlExecutionStack, SqlRuntimeDriverInstance } from '../src/sql-context';
import { createExecutionContext } from '../src/sql-context';

declare const contract: Contract<SqlStorage>;
declare const stack: SqlExecutionStack<'postgres'>;
declare const driver: RuntimeDriverDescriptor<
  'sql',
  'postgres',
  unknown,
  SqlRuntimeDriverInstance<'postgres'>
>;

test('createExecutionContext takes the contract and the stack, and no driver', () => {
  createExecutionContext({ contract, stack });
  // @ts-expect-error the driver option is removed
  createExecutionContext({ contract, stack, driver });
});
