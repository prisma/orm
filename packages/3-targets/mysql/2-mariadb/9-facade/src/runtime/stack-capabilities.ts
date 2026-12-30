import type mariadbAdapter from '@internal/adapter-mariadb/runtime';
import type { Contract } from '@internal/contract/types';
import type mariadbDriver from '@internal/driver-mariadb/runtime';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { StackProvides } from '@internal/sql-runtime';

/**
 * The check `mariadb()` makes against the adapter and driver it runs with. A function generic over contracts that creates a client compiles for any contract, so its callers are checked only when the client is created.
 */
export type MariadbStackProvides<TContract extends Contract<SqlStorage>> = StackProvides<
  TContract,
  {
    readonly adapter: typeof mariadbAdapter;
    readonly driver: typeof mariadbDriver;
  }
>;
