import type sqliteAdapter from '@internal/adapter-sqlite/runtime';
import type { Contract } from '@internal/contract/types';
import type sqliteDriver from '@internal/driver-sqlite/runtime';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { StackProvides } from '@internal/sql-runtime';

/**
 * The check `sqlite()` makes against the adapter and driver it runs with. A function generic over contracts that creates a client compiles for any contract, so its callers are checked only when the client is created.
 */
export type SqliteStackProvides<TContract extends Contract<SqlStorage>> = StackProvides<
  TContract,
  {
    readonly adapter: typeof sqliteAdapter;
    readonly driver: typeof sqliteDriver;
  }
>;
