import { describe, expect, it, vi } from 'vitest';
import { AsyncIterableResult } from '../src/execution/async-iterable-result';
import { rowsOnFirstRead } from '../src/execution/rows-on-first-read';
import {
  collect,
  done,
  iteratorOf,
  row,
  type SourceOptions,
  source,
  withResource,
} from './rows-on-first-read-fixtures';

describe('rowsOnFirstRead(rows, { assertCanRead })', () => {
  /** Refuses at the given call of `assertCanRead`. */
  function checked(refusedAt: number, options: SourceOptions = {}) {
    const trace: string[] = [];
    let calls = 0;
    const result = rowsOnFirstRead(
      () => {
        trace.push('rows');
        return source(trace, options);
      },
      {
        assertCanRead: () => {
          trace.push('check');
          calls += 1;
          if (calls === refusedAt) throw new Error('refused');
        },
      },
    );
    return { result, trace };
  }

  it('checks before the rows, when each arrives and before a loop asks on', async () => {
    const looped = checked(0);
    expect(await collect(looped.result)).toEqual([1, 2]);
    expect(looped.trace).toEqual([
      ...['check', 'rows', 'next', 'check'],
      ...['check', 'next', 'check'],
      ...['check', 'next'],
    ]);

    const awaited = checked(0);
    expect(await awaited.result).toEqual([1, 2]);
    expect(awaited.trace).toEqual(['check', 'rows', 'read whole', 'check', 'check']);
  });

  it.each([
    ['before the rows', 1, ['check']],
    ['when a row arrives', 2, ['check', 'rows', 'next', 'check', 'returned']],
    ['before the next row', 3, ['check', 'rows', 'next', 'check', 'check', 'returned']],
  ])('ends the reading when it refuses %s', async (_when, refusedAt, expected) => {
    const { result, trace } = checked(refusedAt, { returnFailure: new Error('not closed') });
    const iterator = iteratorOf(result);
    const read = async () => {
      while (!(await iterator.next()).done);
    };

    await expect(read()).rejects.toThrow('refused');

    expect(await iterator.next()).toEqual(done);
    expect(trace).toEqual(expected);
  });

  it('checks again before a read that waited behind another one', async () => {
    const { result, trace } = checked(3);
    const iterator = iteratorOf(result);

    const [first, second] = await Promise.allSettled([iterator.next(), iterator.next()]);

    expect(first).toEqual({ status: 'fulfilled', value: row(1) });
    expect(second).toMatchObject({ status: 'rejected', reason: { message: 'refused' } });
    expect(trace).toEqual(['check', 'rows', 'next', 'check', 'check', 'returned']);
  });

  it('ends the rows beneath as stopped wherever it refuses', async () => {
    for (const refusedAt of [2, 3]) {
      const beneath = withResource();
      let calls = 0;
      const checked = rowsOnFirstRead(() => beneath.result, {
        assertCanRead: () => {
          calls += 1;
          if (calls === refusedAt) throw new Error('refused');
        },
      });

      await expect(collect(checked)).rejects.toThrow('refused');

      expect(beneath.trace.at(-1)).toBe('close session stopped');
    }
  });

  it('is done after the rows beneath refused the first read, and checks no more', async () => {
    const assertCanRead = vi.fn();
    const refusing = rowsOnFirstRead<number>(() => {
      throw new Error('refused beneath');
    });
    const iterator = iteratorOf(rowsOnFirstRead(() => refusing, { assertCanRead }));
    await expect(iterator.next()).rejects.toThrow('refused beneath');
    assertCanRead.mockClear();

    expect(await iterator.next()).toEqual(done);
    expect(assertCanRead).not.toHaveBeenCalled();
  });

  it('refuses awaited rows, before the rows and when one arrives', async () => {
    const before = checked(1);
    await expect(before.result.toArray()).rejects.toThrow('refused');
    expect(before.trace).toEqual(['check']);

    await expect(checked(3).result.toArray()).rejects.toThrow('refused');
  });

  it('checks nothing once the caller has stopped', async () => {
    const { result, trace } = checked(3);
    const iterator = iteratorOf(result);
    await iterator.next();
    await iterator.return();

    expect(await iterator.next()).toEqual(done);
    expect(trace).toEqual(['check', 'rows', 'next', 'check', 'returned']);
  });
});

it('gives the error of assertCanRead when closing the rows throws at once', async () => {
  const refused = new Error('refused');
  const rows = {
    next: async () => row(1),
    return: () => {
      throw new Error('not closed');
    },
  };
  const result = rowsOnFirstRead(
    () => new AsyncIterableResult(rows as unknown as AsyncGenerator<number, void, unknown>),
    {
      assertCanRead: vi
        .fn()
        .mockReturnValueOnce(undefined)
        .mockReturnValueOnce(undefined)
        .mockImplementation(() => {
          throw refused;
        }),
    },
  );
  const loop = result[Symbol.asyncIterator]();
  expect(await loop.next()).toEqual(row(1));

  await expect(loop.next()).rejects.toBe(refused);
});
