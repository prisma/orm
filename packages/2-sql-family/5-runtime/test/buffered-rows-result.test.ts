import { describe, expect, it, vi } from 'vitest';
import { BufferedRowsResult } from '../src/buffered-rows-result';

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
});
