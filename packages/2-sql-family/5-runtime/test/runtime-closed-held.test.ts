import { SqlConnectionError } from '@internal/sql-errors';
import type { ContractSignatureReadResult, SqlQueryable } from '@internal/sql-relational-core/ast';
import { describe, expect, it, vi } from 'vitest';
import { withTransaction } from '../src/sql-runtime';
import {
  affectedCountPlan,
  afterRefusalBegins,
  closedError,
  delay,
  rowsPlan,
  setup,
  setupWithSignatureReader,
} from './closed-runtime-stub';

function absentSignatureReader() {
  return vi.fn<(queryable: SqlQueryable) => Promise<ContractSignatureReadResult>>(async () => ({
    kind: 'absent',
  }));
}

describe('a connection held when close() is called', () => {
  it('keeps working, after the signature was read through the driver, and holds the close until it is released', async () => {
    const readSignature = absentSignatureReader();
    const { runtime, driver, connection } = setupWithSignatureReader(readSignature);
    const held = await runtime.connection();
    expect(readSignature.mock.calls).toEqual([[driver]]);
    let closed = false;
    const closing = runtime.close().then(() => {
      closed = true;
    });

    await expect(held.query(rowsPlan()).toArray()).resolves.toEqual([
      { id: 1 },
      { id: 2 },
      { id: 3 },
    ]);
    await expect(held.execute(affectedCountPlan())).resolves.toEqual({ affectedRows: 1 });
    expect(readSignature).toHaveBeenCalledTimes(1);
    expect(connection.query).toHaveBeenCalled();
    expect(closed).toBe(false);

    await held.release();
    await closing;
    expect(closed).toBe(true);
  });
});

describe('withTransaction when close() is called inside the callback', () => {
  it('runs the callback, commits, releases, resolves with the value, and the driver closes afterwards', async () => {
    const readSignature = absentSignatureReader();
    const { runtime, calls, driver } = setupWithSignatureReader(readSignature);
    let closing: Promise<void> | undefined;

    const result = await withTransaction(runtime, async (tx) => {
      closing = runtime.close();
      await tx.execute(affectedCountPlan());
      return 'committed';
    });
    await closing;

    expect(result).toBe('committed');
    expect(readSignature.mock.calls).toEqual([[driver]]);
    expect(calls).toEqual([
      'acquire',
      'transaction.execute',
      'commit',
      'release',
      'close',
      'closed',
    ]);
  });
});

describe('a transaction and a reload on the runtime that follow each other from the turn of close()', () => {
  it('both complete, because the runtime is busy with database work until the reload ends', async () => {
    const { runtime, calls, hooks } = setup();
    hooks.execute = () => delay(5);
    hooks.commit = () => delay(5);

    const closing = runtime.close();
    const chain = (async () => {
      await withTransaction(runtime, async (tx) => {
        await tx.execute(affectedCountPlan());
        await tx.execute(affectedCountPlan());
      });
      return runtime.execute(affectedCountPlan());
    })();

    await expect(chain).resolves.toEqual({ affectedRows: 1 });
    await closing;
    expect(calls).toEqual([
      'acquire',
      'transaction.execute',
      'transaction.execute',
      'commit',
      'release',
      'driver.execute',
      'close',
      'closed',
    ]);
  });
});

describe('a runtime-scope query inside a transaction callback after the runtime was idle for a turn of the event loop', () => {
  it('is refused at once, and the driver finishes closing only after the connection is released', async () => {
    const { runtime, calls, driver } = setup();
    let closing: Promise<void> | undefined;

    const pending = withTransaction(runtime, async () => {
      closing = runtime.close();
      await afterRefusalBegins();
      await runtime.execute(affectedCountPlan());
    });

    await expect(pending).rejects.toMatchObject(closedError);
    await closing;
    expect(driver.execute).not.toHaveBeenCalled();
    expect(calls.slice(0, 2)).toEqual(['acquire', 'rollback']);
    expect(calls.indexOf('release')).toBeGreaterThan(-1);
    expect(calls.indexOf('release')).toBeLessThan(calls.indexOf('closed'));
  });
});

describe('a signature read that fails', () => {
  it('rejects the call when the database cannot be reached, and is retried by the next query instead of failing every later query', async () => {
    const unreachable = new SqlConnectionError('connect ECONNREFUSED 127.0.0.1:5432');
    const readSignature = vi
      .fn<(queryable: SqlQueryable) => Promise<ContractSignatureReadResult>>()
      .mockRejectedValueOnce(unreachable)
      .mockResolvedValue({ kind: 'absent' });
    const { runtime, driver } = setupWithSignatureReader(readSignature);

    await expect(runtime.execute(affectedCountPlan())).rejects.toBe(unreachable);
    await expect(runtime.execute(affectedCountPlan())).resolves.toEqual({ affectedRows: 1 });

    expect(readSignature).toHaveBeenCalledTimes(2);
    expect(driver.execute).toHaveBeenCalledTimes(1);
  });

  it('runs the query when the read fails for another reason, and is not tried again', async () => {
    const readSignature = vi
      .fn<(queryable: SqlQueryable) => Promise<ContractSignatureReadResult>>()
      .mockRejectedValue(new Error('relation "prisma_contract.marker" does not exist'));
    const { runtime, driver } = setupWithSignatureReader(readSignature);

    await expect(runtime.execute(affectedCountPlan())).resolves.toEqual({ affectedRows: 1 });
    await expect(runtime.execute(affectedCountPlan())).resolves.toEqual({ affectedRows: 1 });

    expect(readSignature).toHaveBeenCalledTimes(1);
    expect(driver.execute).toHaveBeenCalledTimes(2);
  });
});
