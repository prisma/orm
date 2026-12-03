import { describe, expect, it, vi } from 'vitest';
import { defineContract, sqlite3_38, sqliteDriver } from '../src/exports/contract-builder';
import sqlite from '../src/exports/runtime';

describe('sqlite() checks its stack against the contract when its runtime is created', () => {
  it('warns nothing for a contract SQLite builds, which requires the interactive transactions its adapter provides', async () => {
    const contract = defineContract({ requiredCapabilities: [...sqlite3_38, ...sqliteDriver] });
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const db = sqlite({ contract, path: ':memory:', log });

    db.runtime();
    await db.close();

    expect(contract.requiredCapabilities).toContain('conn.interactiveTransactions');
    expect(
      log.warn.mock.calls.filter(([entry]) => entry?.code === 'CONTRACT.CAPABILITIES_NOT_PROVIDED'),
    ).toEqual([]);
  });
});
