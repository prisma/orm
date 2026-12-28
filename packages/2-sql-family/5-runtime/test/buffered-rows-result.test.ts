import type { BufferedQueryRows } from '@internal/sql-relational-core/ast';
import { describe, expect, it, vi } from 'vitest';
import { startActivityOn } from '../src/activity-handle';
import { BufferedRowsResult } from '../src/buffered-rows-result';
import { outcomeWithin, rowsPlan, setup, setupWithSignatureReader } from './closed-runtime-stub';

describe('BufferedRowsResult', () => {
  it('stays lazy until consumed and uses readAll for toArray/await/first', async () => {
    const createGen = vi.fn(async function* () {
      yield 1;
    });
    const readAll = vi.fn(async () => [10, 20, 30]);

    const result = new BufferedRowsResult<number>(createGen, readAll);
    expect(createGen).not.toHaveBeenCalled();
    expect(readAll).not.toHaveBeenCalled();

    const rows = await result;
    expect(rows).toEqual([10, 20, 30]);
    expect(readAll).toHaveBeenCalledTimes(1);
    expect(createGen).not.toHaveBeenCalled();

    // Repeated toArray() returns memoized result
    expect(await result.toArray()).toEqual([10, 20, 30]);
    expect(readAll).toHaveBeenCalledTimes(1);
  });

  it('memoizes rejections across repeated toArray() calls', async () => {
    const boom = new Error('boom');
    const readAll = vi.fn(async () => {
      throw boom;
    });
    const result = new BufferedRowsResult<number>(async function* () {}, readAll);

    await expect(result.toArray()).rejects.toBe(boom);
    await expect(result.toArray()).rejects.toBe(boom);
    expect(readAll).toHaveBeenCalledTimes(1);
  });

  it('throws RUNTIME.ITERATOR_CONSUMED when iterating after toArray()', async () => {
    const result = new BufferedRowsResult<number>(
      async function* () {
        yield 1;
      },
      async () => [1],
    );

    await result.toArray();

    expect(() => result[Symbol.asyncIterator]()).toThrow(/already been consumed/);
  });

  it('uses lazy generator for for-await and rejects subsequent toArray()', async () => {
    const readAll = vi.fn(async () => [99]);
    const createGen = vi.fn(async function* () {
      yield 1;
      yield 2;
    });
    const result = new BufferedRowsResult<number>(createGen, readAll);

    const collected: number[] = [];
    for await (const row of result) {
      collected.push(row);
    }

    expect(collected).toEqual([1, 2]);
    expect(createGen).toHaveBeenCalledTimes(1);
    expect(readAll).not.toHaveBeenCalled();
    await expect(result.toArray()).rejects.toThrow(/already been consumed/);
  });

  it('supports first() and firstOrThrow() via readAll', async () => {
    const readAll = vi.fn(async () => [7, 8]);
    const result = new BufferedRowsResult<number>(async function* () {}, readAll);

    expect(await result.first()).toBe(7);
    expect(readAll).toHaveBeenCalledTimes(1);

    const empty = new BufferedRowsResult<number>(
      async function* () {},
      async () => [],
    );
    await expect(empty.firstOrThrow()).rejects.toThrow(/Expected at least one row/);
  });

  it('falls back to collectGenerator when readAll is omitted and catches synchronous readAll throws', async () => {
    const withoutReadAll = new BufferedRowsResult<number>(async function* () {
      yield 4;
      yield 5;
    });
    expect(await withoutReadAll.toArray()).toEqual([4, 5]);

    const boom = new Error('sync readAll failure');
    const syncThrow = new BufferedRowsResult<number>(
      async function* () {},
      () => {
        throw boom;
      },
    );
    await expect(syncThrow.toArray()).rejects.toBe(boom);
    await expect(syncThrow.toArray()).rejects.toBe(boom);
  });
});

describe('SqlRuntimeBase buffered queryRows pipeline', () => {
  it('uses queryRows for records and values modes when no middleware is attached, and falls back to query() with middleware', async () => {
    const { runtime, driver } = setup();
    const queryRows = vi.fn(
      async (): Promise<BufferedQueryRows> => ({
        kind: 'values',
        columns: ['id', 'name'],
        rows: [
          [1, 'Ada'],
          [2, 'Grace'],
        ],
      }),
    );
    driver.queryRows = queryRows;

    const rows = await runtime.query(rowsPlan()).toArray();
    expect(rows).toEqual([{ id: 1 }, { id: 2 }]);
    expect(queryRows).toHaveBeenCalledTimes(1);
    expect(driver.query).not.toHaveBeenCalled();

    queryRows.mockResolvedValueOnce({
      kind: 'records',
      rows: [{ id: 3 }],
    });
    expect(await runtime.query(rowsPlan()).toArray()).toEqual([{ id: 3 }]);

    const withMiddleware = setup({
      middleware: [{ name: 'noop', familyId: 'sql' }],
    });
    const mwQueryRows = vi.fn(
      async (): Promise<BufferedQueryRows> => ({ kind: 'records', rows: [] }),
    );
    withMiddleware.driver.queryRows = mwQueryRows;
    await withMiddleware.runtime.query(rowsPlan()).toArray();
    expect(mwQueryRows).not.toHaveBeenCalled();
    expect(withMiddleware.driver.query).toHaveBeenCalledTimes(1);
  });

  it('drains #inFlight on ended activity errors so runtime.close() does not hang', async () => {
    const { runtime, driver } = setup();
    const queryRows = vi.fn(
      async (): Promise<BufferedQueryRows> => ({ kind: 'records', rows: [] }),
    );
    driver.queryRows = queryRows;

    const handle = await startActivityOn(runtime, {
      kind: 'orm-call',
      contentHash: async () => 'h',
    });
    await handle.end({ outcome: 'succeeded' });

    await expect(handle.query(rowsPlan()).toArray()).rejects.toMatchObject({
      code: 'RUNTIME.ACTIVITY_NOT_ACCEPTING_CHILDREN',
    });
    expect(queryRows).not.toHaveBeenCalled();
    expect(await outcomeWithin(runtime.close(), 200)).toEqual({ resolved: undefined });
  });

  it('aborts before invoking queryRows when signal aborts during setupDriverExecution', async () => {
    const controller = new AbortController();
    const { runtime, driver } = setupWithSignatureReader(async () => {
      controller.abort(new Error('aborted during signature check'));
      return { kind: 'absent' };
    });
    const queryRows = vi.fn(
      async (): Promise<BufferedQueryRows> => ({ kind: 'records', rows: [] }),
    );
    driver.queryRows = queryRows;

    await expect(
      runtime.query(rowsPlan(), { signal: controller.signal }).toArray(),
    ).rejects.toMatchObject({ code: 'RUNTIME.ABORTED' });
    expect(queryRows).not.toHaveBeenCalled();
  });
});
