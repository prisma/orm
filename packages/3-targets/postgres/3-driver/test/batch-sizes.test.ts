import { describe, expect, it } from 'vitest';
import { createBatchSizer } from '../src/batch-sizes';

const rowsOf = (count: number, width: number) =>
  Array.from({ length: count }, () => ({ id: null, text: 'x'.repeat(width) }));

/** The batch sizes that a cursor asks for when every batch arrives full, and all rows of the first batch have the first width and take the first time each, and so on. */
function requestedSizes(
  option: number | 'auto',
  widths: readonly number[],
  millisecondsPerRow: readonly number[] = [],
): number[] {
  const batchSizer = createBatchSizer(option);
  const asked = [batchSizer.first];
  for (const [index, width] of widths.entries()) {
    const count = asked.at(-1) ?? 0;
    batchSizer.batchArrived(rowsOf(count, width));
    asked.push(batchSizer.next(count * (millisecondsPerRow[index] ?? 0)));
  }
  return asked;
}

describe('a number', () => {
  it('is what every request asks for', () => {
    expect(requestedSizes(7, [10, 1_000_000, 10], [0, 0, 1000])).toEqual([7, 7, 7, 7]);
  });
});

describe('auto', () => {
  it('asks for as many rows as have arrived, and never for more than 5,000', () => {
    expect(requestedSizes('auto', [10, 10, 10, 10, 10, 10, 10, 10])).toEqual([
      100, 100, 200, 400, 800, 1600, 3200, 5000, 5000,
    ]);
  });

  it('asks for no more than 4 MB of rows as wide as the last ones', () => {
    expect(requestedSizes('auto', [102_400, 102_400, 102_400])).toEqual([100, 40, 40, 40]);
  });

  it('asks for one row when a single one has more than 4 MB', () => {
    expect(requestedSizes('auto', [5_000_000])).toEqual([100, 1]);
  });

  it('asks for few rows once wide ones have followed narrow ones, and for more after narrow ones', () => {
    expect(requestedSizes('auto', [10, 10, 10, 102_400, 10])).toEqual([
      100, 100, 200, 400, 40, 840,
    ]);
  });

  it('counts binary values, too', () => {
    const batchSizer = createBatchSizer('auto');
    batchSizer.batchArrived([{ bytes: new Uint8Array(2_097_152) }, { bytes: null }]);
    expect(batchSizer.next(0)).toBe(2);
    batchSizer.batchArrived(
      Array.from({ length: 10 }, () => ({ bytes: new Uint8Array(2_097_152) })),
    );
    expect(batchSizer.next(0)).toBe(2);
  });

  it('grows when rows have no text at all', () => {
    const batchSizer = createBatchSizer('auto');
    batchSizer.batchArrived(Array.from({ length: 100 }, () => ({ id: null })));
    expect(batchSizer.next(0)).toBe(100);
  });

  it('asks for no more rows than take about a second', () => {
    expect(requestedSizes('auto', [10, 10, 10, 10], [5, 5, 5, 4])).toEqual([
      100, 100, 200, 200, 250,
    ]);
  });

  it('asks for no fewer than 100 rows because of the time', () => {
    expect(requestedSizes('auto', [10, 10, 10], [50, 3000, 0])).toEqual([100, 100, 100, 300]);
  });
});
