import { describe, expect, it, vi } from 'vitest';
import { defineContract, sqlite3_38, sqliteDriver } from '../src/exports/contract-builder';
import sqlite from '../src/exports/runtime';

const refusal = {
  code: 'ORM.CAPABILITY_MISSING',
  message:
    "`transaction()` is unavailable: your contract declares no dependency on `conn.interactiveTransactions`. To enable it, add `conn.interactiveTransactions` to your contract's required capabilities.",
  meta: { capability: 'conn.interactiveTransactions', method: 'transaction' },
};

describe('transaction() and the interactive transactions the contract requires', () => {
  it('is refused for a contract that does not list them, before it takes a connection', async () => {
    const db = sqlite({
      contract: defineContract({ requiredCapabilities: sqlite3_38 }),
      path: ':memory:',
    });
    const connect = vi.spyOn(db.runtime(), 'connection');

    // @ts-expect-error the contract declares no dependency on conn.interactiveTransactions
    await expect(db.transaction(async () => 1)).rejects.toMatchObject(refusal);
    expect(connect).not.toHaveBeenCalled();
    await db.close();
  });

  it("runs for a contract that lists the driver's capabilities", async () => {
    const db = sqlite({
      contract: defineContract({ requiredCapabilities: [...sqlite3_38, ...sqliteDriver] }),
      path: ':memory:',
    });

    await expect(db.transaction(async () => 1)).resolves.toBe(1);
    await db.close();
  });
});
