import { describe, expect, it, vi } from 'vitest';
import mariadb from '../../src/exports/runtime';
import { contractFromJson } from '../../src/exports/static';
import type { Contract } from '../fixtures/generated/contract.d';
import contractJson from '../fixtures/generated/contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(contractJson);

describe('mariadb() checks its stack against the contract when its runtime is created', () => {
  it('warns nothing for an emitted contract, which requires the interactive transactions its adapter provides', async () => {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const db = mariadb({ contract, log });

    db.runtime();
    await db.close();

    expect(contract.requiredCapabilities['conn']).toEqual({ interactiveTransactions: true });
    expect(
      log.warn.mock.calls.filter(([entry]) => entry?.code === 'CONTRACT.CAPABILITIES_NOT_PROVIDED'),
    ).toEqual([]);
  });
});
