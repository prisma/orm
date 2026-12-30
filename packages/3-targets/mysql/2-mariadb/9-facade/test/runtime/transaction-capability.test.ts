import { AsyncIterableResult } from '@internal/framework-components/runtime';
import type { RuntimeConnection } from '@internal/sql-runtime';
import { describe, expect, it, vi } from 'vitest';
import { defineContract, mariadb10_11, mariadbDriver } from '../../src/exports/contract-builder';
import mariadb from '../../src/exports/runtime';

const refusal = {
  code: 'ORM.CAPABILITY_MISSING',
  message:
    "`transaction()` is unavailable: your contract declares no dependency on `conn.interactiveTransactions`. To enable it, add `conn.interactiveTransactions` to your contract's required capabilities.",
  meta: { capability: 'conn.interactiveTransactions', method: 'transaction' },
};

function stubConnection() {
  const tx = {
    signal: new AbortController().signal,
    query: () => new AsyncIterableResult((async function* () {})()),
    execute: async () => ({ affectedRows: 0 }),
    commit: vi.fn(async () => {}),
    rollback: vi.fn(async () => {}),
    transaction: vi.fn(async (): Promise<never> => {
      throw new Error('transaction is not stubbed');
    }),
  };
  const connection = {
    ...tx,
    transaction: vi.fn(async (_options: Parameters<RuntimeConnection['transaction']>[0]) => tx),
    release: vi.fn(async () => {}),
    destroy: vi.fn(async () => {}),
  };
  return { connection, tx };
}

describe('transaction() and the interactive transactions the contract requires', () => {
  it('is refused for a contract that does not list them, before it takes a connection', async () => {
    const db = mariadb({ contract: defineContract({ requiredCapabilities: mariadb10_11 }) });
    const connect = vi.spyOn(db.runtime(), 'connection');

    // @ts-expect-error the contract declares no dependency on conn.interactiveTransactions
    await expect(db.transaction(async () => 1)).rejects.toMatchObject(refusal);
    expect(connect).not.toHaveBeenCalled();
    await db.close();
  });

  it("runs for a contract that lists the driver's capabilities", async () => {
    const db = mariadb({
      contract: defineContract({ requiredCapabilities: [...mariadb10_11, ...mariadbDriver] }),
    });
    const { connection, tx } = stubConnection();
    vi.spyOn(db.runtime(), 'connection').mockResolvedValue(connection);

    await expect(db.transaction(async () => 1)).resolves.toBe(1);
    expect(tx.commit).toHaveBeenCalledOnce();
    await db.close();
  });
});
