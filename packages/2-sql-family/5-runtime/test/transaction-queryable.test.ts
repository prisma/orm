import type { SqlTransaction } from '@internal/sql-relational-core/ast';
import { describe, expect, it, vi } from 'vitest';
import { type OpenTransaction, TransactionQueryable } from '../src/runtime-transaction';

const openTransaction = {} as OpenTransaction;
const request = { sql: 'select 1', params: [] };

function driverTransaction(): SqlTransaction {
  return {
    query: vi.fn(),
    execute: vi.fn(),
    commit: vi.fn(),
    rollback: vi.fn(),
    savepoint: vi.fn(),
  };
}

describe('TransactionQueryable', () => {
  it('passes every call on to the driver transaction', () => {
    const driverTx = { ...driverTransaction(), explain: vi.fn() };
    const queryable = new TransactionQueryable(driverTx, openTransaction);

    queryable.query(request);
    queryable.execute(request);
    queryable.explain?.(request);

    for (const member of [driverTx.query, driverTx.execute, driverTx.explain]) {
      expect(member).toHaveBeenCalledExactlyOnceWith(request);
    }
  });

  it('has no explain when the driver transaction has none', () => {
    expect('explain' in new TransactionQueryable(driverTransaction(), openTransaction)).toBe(false);
  });
});
