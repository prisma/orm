import type mysqlAdapter from '@internal/adapter-mysql/runtime';
import type { Contract } from '@internal/contract/types';
import type mysqlDriver from '@internal/driver-mysql/runtime';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { StackProvides } from '@internal/sql-runtime';

/**
 * The check `mysql()` makes against the adapter and driver it runs with. A function generic over contracts that creates a client compiles for any contract, so its callers are checked only when the client is created.
 */
export type MysqlStackProvides<TContract extends Contract<SqlStorage>> = StackProvides<
  TContract,
  {
    readonly adapter: typeof mysqlAdapter;
    readonly driver: typeof mysqlDriver;
  }
>;
