import mysqlDriver from '@internal/driver-mysql/runtime';
import { RawQueryAst } from '@internal/sql-relational-core/ast';
import { planFromAst } from '@internal/sql-relational-core/plan';
import { type SqlMiddleware, startActivityOn } from '@internal/sql-runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';
import mysql from '../../src/exports/runtime';
import { contractFromJson } from '../../src/exports/static';
import type { Contract } from '../fixtures/generated/contract.d';
import contractJson from '../fixtures/generated/contract.json' with { type: 'json' };

declare module '@internal/framework-components/runtime' {
  interface ClientActivityRegistry {
    'mysql-close-call': { result: unknown };
  }
}

const contract = contractFromJson<Contract>(contractJson);
const testCall = { kind: 'mysql-close-call', contentHash: async () => 'call' } as const;
const unreachable = 'mysql://root@127.0.0.1:1/none';
const postgresOnly = {
  name: 'postgres-only',
  familyId: 'sql',
  targetId: 'postgres',
} as SqlMiddleware;

function driverCloseCalls() {
  const calls = { count: 0 };
  const createDriver = mysqlDriver.create.bind(mysqlDriver);
  vi.spyOn(mysqlDriver, 'create').mockImplementationOnce((options) => {
    const driver = createDriver(options);
    const close = driver.close.bind(driver);
    vi.spyOn(driver, 'close').mockImplementation(() => {
      calls.count += 1;
      return close();
    });
    return driver;
  });
  return calls;
}

function driverConnectsWhenReleased() {
  let release: () => void = () => undefined;
  const settled = new Promise<void>((resolve) => {
    release = resolve;
  });
  const createDriver = mysqlDriver.create.bind(mysqlDriver);
  vi.spyOn(mysqlDriver, 'create').mockImplementationOnce((options) => {
    const driver = createDriver(options);
    const connect = driver.connect.bind(driver);
    vi.spyOn(driver, 'connect').mockImplementationOnce(async (binding) => {
      await settled;
      return connect(binding);
    });
    return driver;
  });
  return release;
}

afterEach(() => {
  vi.restoreAllMocks();
});

async function stillPending(promise: Promise<unknown>): Promise<boolean> {
  const pending = Symbol('pending');
  const winner = await Promise.race([
    promise.then(
      () => undefined,
      () => undefined,
    ),
    new Promise((resolve) => setTimeout(resolve, 0, pending)),
  ]);
  return winner === pending;
}

describe('mysql close()', () => {
  it('closes through the runtime, so it waits for an activity open on db.runtime() to end', async () => {
    const db = mysql({ contract });
    const call = await startActivityOn(db.runtime(), testCall);

    const closing = db.close();
    const pendingWhileOpen = await stillPending(closing);
    await call.end({ outcome: 'succeeded', result: undefined });

    expect(pendingWhileOpen).toBe(true);
    await expect(closing).resolves.toBeUndefined();
  });

  it('closes the driver when building the runtime failed after the driver was created', async () => {
    const closes = driverCloseCalls();
    const db = mysql({ contract, url: unreachable, middleware: [postgresOnly] });

    await expect(db.connect()).rejects.toMatchObject({
      code: 'RUNTIME.MIDDLEWARE_TARGET_MISMATCH',
    });
    await db.close();

    expect(closes.count).toBe(1);
  });

  it('refuses a statement on a held runtime at once while the close waits for a pending connect', async () => {
    const release = driverConnectsWhenReleased();
    const db = mysql({ contract, url: unreachable });
    const runtime = db.runtime();

    const closing = db.close();
    const refused = runtime
      .query(planFromAst(RawQueryAst.rows(['select 1 as one'], {}), contract))
      .toArray();
    release();

    await expect(refused).rejects.toMatchObject({ message: 'Runtime is closed' });
    await expect(closing).resolves.toBeUndefined();
  });
});
