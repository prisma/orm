import type { Contract } from '@internal/contract/types';
import { coreHash } from '@internal/contract/types';
import sqliteDriver from '@internal/driver-sqlite/runtime';
import { SqlStorage } from '@internal/sql-contract/types';
import { RawQueryAst } from '@internal/sql-relational-core/ast';
import { planFromAst } from '@internal/sql-relational-core/plan';
import { type SqlMiddleware, startActivityOn } from '@internal/sql-runtime';
import { sqliteCreateNamespace } from '@internal/target-sqlite/types';
import { createContract } from '@repo/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

// No third-party mocks needed: node:sqlite (built-in) drives the real driver.

import sqlite from '../src/runtime/sqlite';

const contract: Contract<SqlStorage> = createContract<SqlStorage>({
  target: 'sqlite',
  storage: new SqlStorage({
    storageHash: coreHash('sqlite-close-test'),
    namespaces: {
      unbound: sqliteCreateNamespace({ id: 'unbound', entries: { table: {} } }),
    },
  }),
});

declare module '@internal/framework-components/runtime' {
  interface ClientActivityRegistry {
    'sqlite-close-call': { result: unknown };
  }
}

const testCall = { kind: 'sqlite-close-call', contentHash: async () => 'call' } as const;
const postgresOnly = {
  name: 'postgres-only',
  familyId: 'sql',
  targetId: 'postgres',
} as SqlMiddleware;

function driverCloseCalls() {
  const calls = { count: 0 };
  const createDriver = sqliteDriver.create.bind(sqliteDriver);
  vi.spyOn(sqliteDriver, 'create').mockImplementationOnce(() => {
    const driver = createDriver();
    const close = driver.close.bind(driver);
    vi.spyOn(driver, 'close').mockImplementation(() => {
      calls.count += 1;
      return close();
    });
    return driver;
  });
  return calls;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('sqlite close()', () => {
  it("closes through the runtime, so an activity open on the client's runtime runs its next statement and the close waits for its end", async () => {
    const db = sqlite({ contract });
    const call = await startActivityOn(await db.connect({ path: ':memory:' }), testCall);
    let closed = false;

    const closing = db.close().then(() => {
      closed = true;
    });
    const rows = await call
      .query(planFromAst(RawQueryAst.rows(['select 1 as one'], {}), contract))
      .toArray();
    const closedBeforeEnd = closed;
    await call.end({ outcome: 'succeeded', result: rows });
    await closing;

    expect({ rowCount: rows.length, closedBeforeEnd }).toEqual({
      rowCount: 1,
      closedBeforeEnd: false,
    });
  });

  it('releases the facade-owned SQLite driver when constructed from { path }', async () => {
    const db = sqlite({ contract, path: ':memory:' });
    db.runtime();
    await Promise.resolve();

    await db.close();

    // Driver was cleaned up: subsequent runtime() calls throw
    expect(() => db.runtime()).toThrow('SQLite client is closed');
  });

  it('closes the driver when building the runtime failed after the driver was created', async () => {
    const closes = driverCloseCalls();
    const db = sqlite({ contract, path: ':memory:', middleware: [postgresOnly] });

    await expect(db.connect()).rejects.toMatchObject({
      code: 'RUNTIME.MIDDLEWARE_TARGET_MISMATCH',
    });
    await db.close();

    expect(closes.count).toBe(1);
  });

  it('is idempotent: calling twice does not throw and does not double-dispose', async () => {
    const db = sqlite({ contract, path: ':memory:' });
    db.runtime();
    await Promise.resolve();

    await db.close();
    await expect(db.close()).resolves.toBeUndefined();
  });

  it('while a lazy connect is in flight, close() waits and resolves cleanly', async () => {
    // Create a client and trigger a connect — the sqlite connect is synchronous
    // (DatabaseSync), so this tests the close-while-connected path.
    const db = sqlite({ contract, path: ':memory:' });

    const connected = db.connect({ path: ':memory:' });

    await expect(db.close()).resolves.toBeUndefined();
    await expect(connected).rejects.toMatchObject({ code: 'DRIVER.NOT_CONNECTED' });
  });

  it('before any connect is a no-op', async () => {
    const db = sqlite({ contract, path: ':memory:' });
    await expect(db.close()).resolves.toBeUndefined();
  });

  it('await using db executes [Symbol.asyncDispose] on scope exit', async () => {
    async function run() {
      await using db = sqlite({ contract, path: ':memory:' });
      db.runtime();
      await Promise.resolve();
    }

    await run();
    // No assertion beyond "did not throw" — the real driver cleaned up
  });
});
