import type mariadbAdapter from '@internal/adapter-mariadb/runtime';
import type { StackProvides } from '@internal/sql-runtime';
import { expectTypeOf, test } from 'vitest';
import * as config from '../src/exports/config';
import { defineContract, mariadb10_11, mariadbDriver } from '../src/exports/contract-builder';
import mariadb from '../src/exports/runtime';
import type { MariadbStackProvides } from '../src/runtime/stack-capabilities';

test('the lists are typed as the union of their literal keys, the same from /contract-builder and /config', () => {
  expectTypeOf<(typeof mariadb10_11)[number]>().toEqualTypeOf<
    'db.defaultInInsert' | 'db.jsonAgg' | 'db.rightJoin'
  >();
  expectTypeOf<(typeof mariadbDriver)[number]>().toEqualTypeOf<'conn.interactiveTransactions'>();
  expectTypeOf(config.mariadb10_11).toEqualTypeOf(mariadb10_11);
  expectTypeOf(config.mariadbDriver).toEqualTypeOf(mariadbDriver);
});

test('the contract type lists exactly the keys the author writes', () => {
  const contract = defineContract({ requiredCapabilities: [...mariadb10_11, ...mariadbDriver] });
  expectTypeOf<(typeof contract.requiredCapabilities)[number]>().toEqualTypeOf<
    (typeof mariadb10_11)[number] | 'conn.interactiveTransactions'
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
      contract: { path: './prisma/contract.ts', requiredCapabilities: mariadb10_11 },
    });
  () => config.defineConfig({ contract: './prisma/contract.ts' });
  () =>
    config.defineConfig({
      contract: { path: './prisma/contract.prisma', requiredCapabilities: [...mariadb10_11] },
    });
});

test('a contract that requires a connection capability the driver does not provide is a type error naming it', () => {
  const provided = defineContract({ requiredCapabilities: [...mariadb10_11, ...mariadbDriver] });
  const notProvided = defineContract({
    requiredCapabilities: [...mariadb10_11, ...mariadbDriver, 'conn.notProvided'],
  });
  () => mariadb({ contract: provided });
  () =>
    // @ts-expect-error conn.notProvided is required by the contract but not provided by this client's connection
    mariadb({ contract: notProvided });
  expectTypeOf<
    keyof MariadbStackProvides<typeof notProvided>
  >().toEqualTypeOf<"conn.notProvided is required by the contract but not provided by this client's connection">();
  expectTypeOf<MariadbStackProvides<typeof provided>>().toEqualTypeOf<unknown>();
});

test('with a driver that lacks interactive transactions, a contract that requires them is a type error naming them', () => {
  const contract = defineContract({ requiredCapabilities: [...mariadb10_11, ...mariadbDriver] });
  interface StubStack {
    readonly adapter: typeof mariadbAdapter;
    readonly driver: { readonly capabilities: readonly never[] };
  }
  expectTypeOf<
    keyof StackProvides<typeof contract, StubStack>
  >().toEqualTypeOf<"conn.interactiveTransactions is required by the contract but not provided by this client's connection">();
});

test("transaction() is a type error naming the capability for a contract without the driver's list, and accepts a callback for one with it", () => {
  const withTheDriver = mariadb({
    contract: defineContract({ requiredCapabilities: [...mariadb10_11, ...mariadbDriver] }),
  });
  expectTypeOf(withTheDriver.transaction(async () => 1)).toEqualTypeOf<Promise<number>>();
  const withoutTheDriver = mariadb({
    contract: defineContract({ requiredCapabilities: mariadb10_11 }),
  });
  () =>
    // @ts-expect-error the contract declares no dependency on conn.interactiveTransactions
    withoutTheDriver.transaction(async () => 1);
  expectTypeOf<Parameters<typeof withoutTheDriver.transaction<number>>[0]>().toExtend<{
    readonly '`transaction()` is unavailable: your contract declares no dependency on `conn.interactiveTransactions`': never;
  }>();
});
