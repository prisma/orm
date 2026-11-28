import type postgresAdapter from '@internal/adapter-postgres/runtime';
import type { Contract } from '@internal/contract/types';
import type postgresDriverDescriptor from '@internal/driver-postgres/runtime';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { StackProvides } from '@internal/sql-runtime';
import { expectTypeOf, test } from 'vitest';
import { defineContract, postgres18, postgresDriver } from '../src/exports/contract-builder';
import postgres from '../src/exports/runtime';
import postgresServerless from '../src/exports/serverless';

const url = 'postgres://localhost/db';

const withTheDriver = defineContract({ requiredCapabilities: [...postgres18, ...postgresDriver] });
const withoutInteractiveTransactions = defineContract({ requiredCapabilities: postgres18 });

test('a contract that requires the driver’s capabilities can run transaction() on the client and the serverless connection', async () => {
  const db = postgres({ contract: withTheDriver, url });
  expectTypeOf(db.transaction(async () => 1)).toEqualTypeOf<Promise<number>>();
  const connection = await postgresServerless({ contract: withTheDriver }).connect({ url });
  expectTypeOf(connection.transaction(async () => 1)).toEqualTypeOf<Promise<number>>();
});

test('for a contract whose list lacks interactive transactions, transaction() is a type error that names the capability', async () => {
  const db = postgres({ contract: withoutInteractiveTransactions, url });
  // @ts-expect-error the contract declares no dependency on conn.interactiveTransactions
  db.transaction(async () => 1);
  const connection = await postgresServerless({
    contract: withoutInteractiveTransactions,
  }).connect({ url });
  // @ts-expect-error the contract declares no dependency on conn.interactiveTransactions
  connection.transaction(async () => 1);
  expectTypeOf<Parameters<typeof db.transaction<number>>[0]>().toExtend<{
    readonly '`transaction()` is unavailable: your contract declares no dependency on `conn.interactiveTransactions`': never;
  }>();
});

test('creating a client from a known contract is a type error when its adapter and driver lack a capability the contract requires', () => {
  const contract = defineContract({
    requiredCapabilities: [...postgres18, ...postgresDriver, 'conn.pipelining'],
  });
  // @ts-expect-error conn.pipelining is required by the contract but not provided by this client's connection
  postgres({ contract, url });
  // @ts-expect-error conn.pipelining is required by the contract but not provided by this client's connection
  postgresServerless({ contract });
});

test('a database capability no PostgreSQL version provides is no type error: the client checks only the connection, and signing refuses it', () => {
  const contract = defineContract({
    requiredCapabilities: [...postgres18, ...postgresDriver, 'db.mergeReturning'],
  });
  expectTypeOf<
    StackProvides<
      typeof contract,
      { readonly adapter: typeof postgresAdapter; readonly driver: typeof postgresDriverDescriptor }
    >
  >().toEqualTypeOf<unknown>();
});

// The facade's own driver provides interactive transactions, so this stack stands for one whose driver does not, such as a driver over HTTP.
interface StackOverHttp {
  readonly adapter: typeof postgresAdapter;
  readonly driver: { readonly capabilities: Record<never, never> };
}

const notProvidedByTheStack =
  " is required by the contract but not provided by this client's connection";

test('with a driver that lacks interactive transactions, a contract that requires them is a type error that names them', () => {
  expectTypeOf<
    keyof StackProvides<typeof withTheDriver, StackOverHttp>
  >().toEqualTypeOf<`conn.interactiveTransactions${typeof notProvidedByTheStack}`>();
  expectTypeOf<
    StackProvides<typeof withoutInteractiveTransactions, StackOverHttp>
  >().toEqualTypeOf<unknown>();
});

test("the database's capabilities are left to signing, so no adapter or driver need provide them", () => {
  interface DatabaseOnly {
    readonly adapter: { readonly capabilities: Record<never, never> };
    readonly driver: { readonly capabilities: Record<never, never> };
  }
  expectTypeOf<
    StackProvides<typeof withoutInteractiveTransactions, DatabaseOnly>
  >().toEqualTypeOf<unknown>();
});

test('a contract typed as any passes both checks, as at run time it is checked from its values', () => {
  // JSON.parse returns any.
  const contract: ReturnType<typeof JSON.parse> = withoutInteractiveTransactions;
  const db = postgres({ contract, url });
  db.transaction(async () => 1);
});

test('a function that wraps the client for any contract compiles, and keeps the client’s members', () => {
  function connectTo<TContract extends Contract<SqlStorage>>(contract: TContract) {
    const db = postgres({ contract, url });
    const serverless = postgresServerless({ contract });
    return { db, serverless, orm: db.orm, connect: db.connect };
  }
  expectTypeOf(connectTo(withTheDriver).db.orm).toEqualTypeOf(
    postgres({ contract: withTheDriver, url }).orm,
  );
});

test('a function generic over contracts runs transaction() with its own contract type', () => {
  function inTransaction<TContract extends Contract<SqlStorage>>(contract: TContract) {
    return postgres({ contract, url }).transaction(async (tx) => tx.orm);
  }
  expectTypeOf(inTransaction(withTheDriver)).toEqualTypeOf<
    Promise<ReturnType<typeof postgres<typeof withTheDriver>>['orm']>
  >();
});
