import type { Contract } from '@internal/contract/types';
import { defineContract, postgres18, postgresDriver } from '@internal/postgres/contract-builder';
import type { SqlStorage } from '@internal/sql-contract/types';
import { describe, expect, it, vi } from 'vitest';

vi.mock('pg', () => {
  class Pool {
    on = vi.fn().mockReturnThis();
    connect = vi.fn(async () => ({
      query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
      release: vi.fn(),
      on: vi.fn(),
    }));
    end = vi.fn().mockResolvedValue(undefined);
  }
  return { Pool, Client: class {} };
});

import supabase from '../src/runtime/supabase';

const jwtSecret = 'fixture-jwt-signing-input-not-a-real-credential';

function spyLog() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

async function runtimeCreatedFor(contract: Contract<SqlStorage>, log: ReturnType<typeof spyLog>) {
  const db = await supabase({ contract, jwtSecret, url: 'postgres://localhost/db', log });
  const anon = db.asAnon();
  const plan = anon.raw.sql`SELECT 1 AS one`.returnsRow({ one: 'pg/int4@1' }).build();
  await anon
    .execute(plan)
    .then(() => undefined)
    .catch(() => undefined);
  await db.close();
  return log.warn.mock.calls.filter(
    ([entry]) => entry?.code === 'CONTRACT.CAPABILITIES_NOT_PROVIDED',
  );
}

describe('supabase() checks its stack against the contract when its runtime is created', () => {
  it('warns nothing when the adapter and driver provide what the contract requires', async () => {
    const log = spyLog();
    expect(
      await runtimeCreatedFor(
        defineContract({ requiredCapabilities: [...postgres18, ...postgresDriver] }),
        log,
      ),
    ).toEqual([]);
  });

  it('warns once, naming each capability the stack lacks', async () => {
    const log = spyLog();
    // Typed as any contract, so the compile-time check, tested in stack-capabilities.types.test-d.ts, leaves the run-time one to be seen.
    const contract: Contract<SqlStorage> = defineContract({
      requiredCapabilities: [...postgres18, ...postgresDriver, 'conn.pipelining'],
    });
    expect(await runtimeCreatedFor(contract, log)).toEqual([
      [
        expect.objectContaining({
          code: 'CONTRACT.CAPABILITIES_NOT_PROVIDED',
          missing: ['conn.pipelining'],
        }),
      ],
    ]);
  });
});

describe('transaction() on a role-bound client', () => {
  it('is refused for a contract that does not list interactive transactions', async () => {
    const contract = defineContract({
      requiredCapabilities: postgres18,
    });
    const db = await supabase({ contract, jwtSecret, url: 'postgres://localhost/db' });
    await expect(
      // @ts-expect-error the contract declares no dependency on conn.interactiveTransactions
      db.asAnon().transaction(async () => 1),
    ).rejects.toMatchObject({
      code: 'ORM.CAPABILITY_MISSING',
      meta: { capability: 'conn.interactiveTransactions', method: 'transaction' },
    });
    await db.close();
  });
});
