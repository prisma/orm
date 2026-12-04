import type { Contract as AnyContract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { describe, expect, it, vi } from 'vitest';
import { defineContract, mariadb10_11, mariadbDriver } from '../../src/exports/contract-builder';
import mariadb from '../../src/exports/runtime';
import { contractFromJson } from '../../src/exports/static';
import type { Contract } from '../fixtures/generated/contract.d';
import contractJson from '../fixtures/generated/contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(contractJson);

describe('mariadb() checks its stack against the contract when its runtime is created', () => {
  it('warns nothing for an emitted contract, which requires the interactive transactions its driver provides', async () => {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const db = mariadb({ contract, log });

    db.runtime();
    await db.close();

    expect(contract.requiredCapabilities).toContain('conn.interactiveTransactions');
    expect(
      log.warn.mock.calls.filter(([entry]) => entry?.code === 'CONTRACT.CAPABILITIES_NOT_PROVIDED'),
    ).toEqual([]);
  });

  it('warns once for a contract that requires a connection capability its driver does not provide', async () => {
    const requiringMore = defineContract({
      requiredCapabilities: [...mariadb10_11, ...mariadbDriver, 'conn.notProvided'],
    });
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    // Typed as any contract, so the compile-time check leaves the run-time one to be seen.
    const contract: AnyContract<SqlStorage> = requiringMore;
    const db = mariadb({ contract, log });

    db.runtime();
    await db.close();

    expect(
      log.warn.mock.calls
        .filter(([entry]) => entry?.code === 'CONTRACT.CAPABILITIES_NOT_PROVIDED')
        .map(([entry]) => entry.missing),
    ).toEqual([['conn.notProvided']]);
  });
});
