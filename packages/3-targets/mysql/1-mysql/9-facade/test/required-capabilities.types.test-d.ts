import type mysqlAdapter from '@internal/adapter-mysql/runtime';
import type { StackProvides } from '@internal/sql-runtime';
import { expectTypeOf, test } from 'vitest';
import * as config from '../src/exports/config';
import { defineContract, mysql8_4, mysqlDriver } from '../src/exports/contract-builder';
import mysql from '../src/exports/runtime';
import type { MysqlStackProvides } from '../src/runtime/stack-capabilities';

test('the lists are typed as the union of their literal keys, the same from /contract-builder and /config', () => {
  expectTypeOf<(typeof mysql8_4)[number]>().toEqualTypeOf<
    | 'db.defaultInInsert'
    | 'db.jsonAgg'
    | 'db.jsonAggWithoutTruncation'
    | 'db.outerReferencesInDerivedTables'
    | 'db.rightJoin'
  >();
  expectTypeOf<(typeof mysqlDriver)[number]>().toEqualTypeOf<'conn.interactiveTransactions'>();
  expectTypeOf(config.mysql8_4).toEqualTypeOf(mysql8_4);
  expectTypeOf(config.mysqlDriver).toEqualTypeOf(mysqlDriver);
});

test('the contract type lists exactly the keys the author writes', () => {
  const contract = defineContract({ requiredCapabilities: [...mysql8_4, ...mysqlDriver] });
  expectTypeOf<(typeof contract.requiredCapabilities)[number]>().toEqualTypeOf<
    (typeof mysql8_4)[number] | 'conn.interactiveTransactions'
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
      contract: { path: './prisma/contract.ts', requiredCapabilities: mysql8_4 },
    });
  () => config.defineConfig({ contract: './prisma/contract.ts' });
  () =>
    config.defineConfig({
      contract: { path: './prisma/contract.prisma', requiredCapabilities: [...mysql8_4] },
    });
});

test('a contract that requires a connection capability the driver does not provide is a type error naming it', () => {
  const provided = defineContract({ requiredCapabilities: [...mysql8_4, ...mysqlDriver] });
  const notProvided = defineContract({
    requiredCapabilities: [...mysql8_4, ...mysqlDriver, 'conn.notProvided'],
  });
  () => mysql({ contract: provided });
  () =>
    // @ts-expect-error conn.notProvided is required by the contract but not provided by this client's connection
    mysql({ contract: notProvided });
  expectTypeOf<
    keyof MysqlStackProvides<typeof notProvided>
  >().toEqualTypeOf<"conn.notProvided is required by the contract but not provided by this client's connection">();
  expectTypeOf<MysqlStackProvides<typeof provided>>().toEqualTypeOf<unknown>();
});

test('with a driver that lacks interactive transactions, a contract that requires them is a type error naming them', () => {
  const contract = defineContract({ requiredCapabilities: [...mysql8_4, ...mysqlDriver] });
  interface StubStack {
    readonly adapter: typeof mysqlAdapter;
    readonly driver: { readonly capabilities: readonly never[] };
  }
  expectTypeOf<
    keyof StackProvides<typeof contract, StubStack>
  >().toEqualTypeOf<"conn.interactiveTransactions is required by the contract but not provided by this client's connection">();
});

test("transaction() is a type error naming the capability for a contract without the driver's list, and accepts a callback for one with it", () => {
  const withTheDriver = mysql({
    contract: defineContract({ requiredCapabilities: [...mysql8_4, ...mysqlDriver] }),
  });
  expectTypeOf(withTheDriver.transaction(async () => 1)).toEqualTypeOf<Promise<number>>();
  const withoutTheDriver = mysql({ contract: defineContract({ requiredCapabilities: mysql8_4 }) });
  () =>
    // @ts-expect-error the contract declares no dependency on conn.interactiveTransactions
    withoutTheDriver.transaction(async () => 1);
  expectTypeOf<Parameters<typeof withoutTheDriver.transaction<number>>[0]>().toExtend<{
    readonly '`transaction()` is unavailable: your contract declares no dependency on `conn.interactiveTransactions`': never;
  }>();
});
