import { describe, expect, it, vi } from 'vitest';
import { AsyncIterableResult, mapRows, takeRows } from '../src/execution/async-iterable-result';
import { RowSource } from '../src/execution/row-source';
import { rowsOnFirstRead } from '../src/execution/rows-on-first-read';

/** Every condition of the exception that ADR 366 names has a case here. */
describe('close, when a function given to mapRows threw and closing the rows failed after it', () => {
  const closing = new Error('closing failed');

  /** Rows of the framework whose closing fails. */
  const ofTheFramework = () =>
    rowsOnFirstRead(() => [1, 2], {
      open: async () => undefined,
      close: async () => {
        throw closing;
      },
    });

  /** A row source outside the framework over these rows, which reads all of them in the given way. */
  function outside(
    readWhole: <Out>(map: (value: number) => Out, inner: RowSource<number>) => Promise<Out[]>,
  ) {
    const inner = takeRows(ofTheFramework()) as RowSource<number>;
    return new AsyncIterableResult<number>(
      Object.assign(Object.create(null), {
        [RowSource]: <Out>(map: (value: number) => Out) => readWhole(map, inner),
        next: () => inner.next(),
        return: () => inner.return(),
        throw: (error: unknown) => inner.throw(error),
        [Symbol.asyncIterator]() {
          return this;
        },
      }) as RowSource<number>,
    );
  }
  const passesTheFunctionOn = () => outside((map, inner) => inner[RowSource](map));
  const passesItsOwnFunctionOn = () =>
    outside((map, inner) => inner[RowSource]((value) => map(value)));
  const callsTheFunctionItself = () =>
    outside(async (map, inner) => {
      const { value } = await inner.next();
      try {
        return [map(Number(value))];
      } catch (error) {
        await inner.return().catch(() => undefined);
        throw error;
      }
    });

  const awaited = (rows: AsyncIterableResult<never>) => rows.toArray();
  const loopedOver = async (rows: AsyncIterableResult<never>) => {
    for await (const _row of rows);
  };
  const failed = { outcome: 'failed', error: closing };
  const stopped = { outcome: 'stopped' };

  it.each([
    ['failed', 'awaited rows of the framework', ofTheFramework, awaited, failed],
    ['failed', 'awaited rows of a source that passes it on', passesTheFunctionOn, awaited, failed],
    ['stopped', 'awaited rows of one that wraps it', passesItsOwnFunctionOn, awaited, stopped],
    [
      'stopped',
      'awaited rows of one that calls it itself',
      callsTheFunctionItself,
      awaited,
      stopped,
    ],
    ['failed', 'a loop over rows of one that wraps it', passesItsOwnFunctionOn, loopedOver, failed],
    ['failed', 'a loop over rows of one that calls it', callsTheFunctionItself, loopedOver, failed],
  ])('gets %s for %s', async (_outcome, _rows, rows, read, expected) => {
    const close = vi.fn(async (_session: string, _end: unknown) => {});
    const mapped = mapRows(
      rowsOnFirstRead(() => rows(), { open: async () => 'session', close }),
      (): never => {
        throw new Error('mapping');
      },
    );

    await expect(read(mapped)).rejects.toThrow('mapping');

    expect(close.mock.calls).toEqual([['session', expected]]);
  });
});
