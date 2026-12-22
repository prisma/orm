import type sqliteAdapter from '@internal/adapter-sqlite/runtime';
import type { StackProvides } from '@internal/sql-runtime';
import { expectTypeOf, test } from 'vitest';
import * as config from '../src/exports/config';
import {
  defineContract,
  sqlite3_38,
  sqlite3_39,
  sqliteDriver,
} from '../src/exports/contract-builder';
import sqlite from '../src/exports/runtime';
import type { SqliteStackProvides } from '../src/runtime/stack-capabilities';

test('the lists are typed as the union of their literal keys, the same from /contract-builder and /config', () => {
  expectTypeOf<(typeof sqlite3_38)[number]>().toEqualTypeOf<
    | 'db.insertOnConflictSkip'
    | 'db.insertOnConflictTarget'
    | 'db.insertOnConflictWithoutTarget'
    | 'db.jsonAgg'
    | 'db.jsonAggWithoutTruncation'
    | 'db.outerReferencesInDerivedTables'
    | 'db.returning'
  >();
  expectTypeOf<(typeof sqlite3_39)[number]>().toEqualTypeOf<
    (typeof sqlite3_38)[number] | 'db.fullJoin' | 'db.rightJoin'
  >();
  expectTypeOf<(typeof sqliteDriver)[number]>().toEqualTypeOf<'conn.interactiveTransactions'>();
  expectTypeOf(config.sqlite3_38).toEqualTypeOf(sqlite3_38);
  expectTypeOf(config.sqlite3_39).toEqualTypeOf(sqlite3_39);
  expectTypeOf(config.sqliteDriver).toEqualTypeOf(sqliteDriver);
});

test('the contract type lists exactly the keys the author writes', () => {
  const contract = defineContract({ requiredCapabilities: [...sqlite3_38, ...sqliteDriver] });
  expectTypeOf<(typeof contract.requiredCapabilities)[number]>().toEqualTypeOf<
    (typeof sqlite3_38)[number] | 'conn.interactiveTransactions'
  >();
});

test('a contract with no list and a TypeScript entry with a list are type errors, while a Prisma schema path alone or an entry without a list, which list theirs in a capabilities block, are not', () => {
  () =>
    // @ts-expect-error requiredCapabilities is required
    defineContract({});
  () => config.defineConfig({ contract: './prisma/contract.prisma' });
  () => config.defineConfig({ contract: { path: './prisma/contract.prisma' } });
  () =>
    config.defineConfig({
      // @ts-expect-error a TypeScript contract lists its capabilities in defineContract
      contract: { path: './prisma/contract.ts', requiredCapabilities: sqlite3_38 },
    });
  () => config.defineConfig({ contract: './prisma/contract.ts' });
  () =>
    config.defineConfig({
      contract: { path: './prisma/contract.prisma', requiredCapabilities: [...sqlite3_38] },
    });
});

test('a contract that requires a connection capability the driver does not provide is a type error naming it', () => {
  const provided = defineContract({ requiredCapabilities: [...sqlite3_38, ...sqliteDriver] });
  const notProvided = defineContract({
    requiredCapabilities: [...sqlite3_38, ...sqliteDriver, 'conn.notProvided'],
  });
  () => sqlite({ contract: provided, path: ':memory:' });
  () =>
    // @ts-expect-error conn.notProvided is required by the contract but not provided by this client's connection
    sqlite({ contract: notProvided, path: ':memory:' });
  expectTypeOf<
    keyof SqliteStackProvides<typeof notProvided>
  >().toEqualTypeOf<"conn.notProvided is required by the contract but not provided by this client's connection">();
  expectTypeOf<SqliteStackProvides<typeof provided>>().toEqualTypeOf<unknown>();
});

test('with a driver that lacks interactive transactions, a contract that requires them is a type error naming them', () => {
  const contract = defineContract({ requiredCapabilities: [...sqlite3_38, ...sqliteDriver] });
  interface StubStack {
    readonly adapter: typeof sqliteAdapter;
    readonly driver: { readonly capabilities: readonly never[] };
  }
  expectTypeOf<
    keyof StackProvides<typeof contract, StubStack>
  >().toEqualTypeOf<"conn.interactiveTransactions is required by the contract but not provided by this client's connection">();
});

test("transaction() is a type error naming the capability for a contract without the driver's list, and accepts a callback for one with it", () => {
  const withTheDriver = sqlite({
    contract: defineContract({ requiredCapabilities: [...sqlite3_38, ...sqliteDriver] }),
    path: ':memory:',
  });
  expectTypeOf(withTheDriver.transaction(async () => 1)).toEqualTypeOf<Promise<number>>();
  const withoutTheDriver = sqlite({
    contract: defineContract({ requiredCapabilities: sqlite3_38 }),
    path: ':memory:',
  });
  () =>
    // @ts-expect-error the contract declares no dependency on conn.interactiveTransactions
    withoutTheDriver.transaction(async () => 1);
  expectTypeOf<Parameters<typeof withoutTheDriver.transaction<number>>[0]>().toExtend<{
    readonly '`transaction()` is unavailable: your contract declares no dependency on `conn.interactiveTransactions`': never;
  }>();
});
