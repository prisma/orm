import { AsyncIterableResult } from '@internal/framework-components/runtime';
import type { RuntimeTransaction } from '@internal/sql-runtime';
import { describe, expect, it, vi } from 'vitest';
import mysql from '../../src/exports/runtime';
import { contractFromJson } from '../../src/exports/static';
import type { Contract } from '../fixtures/generated/contract.d';
import contractJson from '../fixtures/generated/contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(contractJson);

describe('tx.invalidated', () => {
  it('changes when the transaction or the savepoint it belongs to ends', async () => {
    const db = mysql({ contract });
    const queryable = {
      signal: new AbortController().signal,
      query: () => new AsyncIterableResult((async function* () {})()),
      execute: async () => ({ affectedRows: 0 }),
      commit: async () => {},
      rollback: async () => {},
    };
    const transaction: RuntimeTransaction = { ...queryable, transaction: async () => transaction };
    vi.spyOn(db.runtime(), 'connection').mockResolvedValue({
      ...queryable,
      transaction: async () => transaction,
      release: async () => {},
      destroy: async () => {},
    });
    const seen: boolean[] = [];

    const outer = await db.transaction(async (tx) => {
      const savepoint = await tx.transaction(async (nested) => {
        seen.push(nested.invalidated);
        return nested;
      });
      seen.push(savepoint.invalidated, tx.invalidated);
      return tx;
    });
    seen.push(outer.invalidated);
    await db.close();

    expect(seen).toEqual([false, true, false, true]);
  });
});
