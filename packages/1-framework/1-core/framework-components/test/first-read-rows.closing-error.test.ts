import { describe, expect, it, vi } from 'vitest';
import { AsyncIterableResult, mapRows } from '../src/execution/async-iterable-result';
import { collect } from './statement-fixtures';

describe('close, when a function given to mapRows threw and closing the rows failed after it', () => {
  const closing = new Error('closing failed');
  const failsToClose = () =>
    new AsyncIterableResult(async () => ({
      rows: () => [1, 2],
      close: async () => {
        throw closing;
      },
    }));

  it.each([
    ['awaited', (rows: AsyncIterableResult<never>) => rows.toArray()],
    ['looped over', (rows: AsyncIterableResult<never>) => collect(rows)],
  ])('gets the error of closing, %s', async (_name, read) => {
    const close = vi.fn(async (_end: unknown) => {});
    const mapped = mapRows(
      new AsyncIterableResult(async () => ({ rows: failsToClose, close })),
      (): never => {
        throw new Error('mapping');
      },
    );

    await expect(read(mapped)).rejects.toThrow('mapping');

    expect(close.mock.calls).toEqual([[{ outcome: 'failed', error: closing }]]);
  });
});
