import type { Contract as AnyContract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { describe, expect, it, vi } from 'vitest';
import { defineContract, sqlite3_38, sqliteDriver } from '../src/exports/contract-builder';
import sqlite from '../src/exports/runtime';

describe('sqlite() checks its stack against the contract when its runtime is created', () => {
  it('warns nothing for a contract SQLite builds, which requires the interactive transactions its driver provides', async () => {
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

  it('warns once for a contract that requires a connection capability its driver does not provide', async () => {
    const requiringMore = defineContract({
      requiredCapabilities: [...sqlite3_38, ...sqliteDriver, 'conn.notProvided'],
    });
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    // Typed as any contract, so the compile-time check leaves the run-time one to be seen.
    const contract: AnyContract<SqlStorage> = requiringMore;
    const db = sqlite({ contract, path: ':memory:', log });

    db.runtime();
    await db.close();

    expect(
      log.warn.mock.calls
        .filter(([entry]) => entry?.code === 'CONTRACT.CAPABILITIES_NOT_PROVIDED')
        .map(([entry]) => entry.missing),
    ).toEqual([['conn.notProvided']]);
  });
});
