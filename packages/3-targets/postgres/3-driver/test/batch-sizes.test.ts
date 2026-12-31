import { describe, expect, it } from 'vitest';
import { createBatchSizer } from '../src/batch-sizes';

const rowsOf = (count: number, width: number) =>
  Array.from({ length: count }, () => ({ id: null, text: 'x'.repeat(width) }));

interface Batch {
  readonly width?: number;
  /** How long the database takes for the batch, beside the round trip, in milliseconds for each row. */
  readonly database?: number;
  /** How long the loop works on each row, in milliseconds. */
  readonly work?: number;
}

/** The batch sizes that a cursor asks for when every batch arrives full. */
function requestedSizes(
  option: number | 'auto',
  batches: readonly Batch[],
  roundTrip = 0,
): number[] {
  const batchSizer = createBatchSizer(option);
  const asked = [batchSizer.first];
  for (const { width = 10, database = 0, work = 0 } of batches) {
    const count = asked.at(-1) ?? 0;
    batchSizer.batchArrived(rowsOf(count, width), roundTrip + count * database);
    asked.push(batchSizer.next(count * work));
  }
  return asked;
}

const widths = (...all: number[]): Batch[] => all.map((width) => ({ width }));

describe('a number', () => {
  it('is what every request asks for', () => {
    expect(requestedSizes(7, [{}, { width: 1_000_000 }, { work: 1000 }])).toEqual([7, 7, 7, 7]);
  });
});

describe('auto', () => {
  it('asks for as many rows as have arrived, and never for more than 5,000', () => {
    expect(requestedSizes('auto', widths(10, 10, 10, 10, 10, 10, 10, 10))).toEqual([
      100, 100, 200, 400, 800, 1600, 3200, 5000, 5000,
    ]);
  });

  it('asks for no more than 4 MB of rows as wide as the last ones', () => {
    expect(requestedSizes('auto', widths(102_400, 102_400, 102_400))).toEqual([100, 40, 40, 40]);
  });

  it('asks for one row when a single one has more than 4 MB', () => {
    expect(requestedSizes('auto', widths(5_000_000))).toEqual([100, 1]);
  });

  it('asks for few rows once wide ones have followed narrow ones, and for more after narrow ones', () => {
    expect(requestedSizes('auto', widths(10, 10, 10, 102_400, 10))).toEqual([
      100, 100, 200, 400, 40, 840,
    ]);
  });

  it('counts binary values, too', () => {
    const batchSizer = createBatchSizer('auto');
    batchSizer.batchArrived([{ bytes: new Uint8Array(2_097_152) }, { bytes: null }], 0);
    expect(batchSizer.next(0)).toBe(2);
    batchSizer.batchArrived(
      Array.from({ length: 10 }, () => ({ bytes: new Uint8Array(2_097_152) })),
      0,
    );
    expect(batchSizer.next(0)).toBe(2);
  });

  it('grows when rows have no text at all', () => {
    const batchSizer = createBatchSizer('auto');
    batchSizer.batchArrived(
      Array.from({ length: 100 }, () => ({ id: null })),
      0,
    );
    expect(batchSizer.next(0)).toBe(100);
  });

  it('asks for no more rows than the loop uses up in about a second', () => {
    const work = [{ work: 5 }, { work: 5 }, { work: 5 }, { work: 4 }];
    expect(requestedSizes('auto', work)).toEqual([100, 100, 200, 200, 250]);
  });

  it('asks for no fewer than 100 rows because of the time', () => {
    const work = [{ work: 50 }, { work: 3000 }, {}];
    expect(requestedSizes('auto', work)).toEqual([100, 100, 100, 300]);
  });

  it('settles at a little more than what the database computes in a second', () => {
    const sizes = requestedSizes('auto', Array(12).fill({ database: 2 }), 10);
    expect(sizes.slice(0, 5)).toEqual([100, 100, 200, 400, 666]);
    expect(Math.max(...sizes)).toBeLessThan(700);
    expect(sizes.at(-1)).toBeGreaterThan(500);
  });

  it('grows as fast when each round trip takes long', () => {
    expect(requestedSizes('auto', [{}, {}, {}, {}], 1100)).toEqual([100, 100, 200, 400, 800]);
  });
});
