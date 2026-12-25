import { describe, expect, it } from 'vitest';
import { numberKeys } from '../../src/statement-graph/number-keys';

const numbersOf = (values: readonly unknown[]) =>
  numberKeys(
    values.map((at) => ({ at })),
    ['at'],
  ).numbers;

describe('numberKeys', () => {
  it('numbers each different key once, and keeps only the columns of the key', () => {
    expect(
      numberKeys(
        [
          { year: 2026, region: 'n', sum: 1 },
          { year: 2026, region: 's', sum: 2 },
          { year: 2026, region: 'n', sum: 3 },
        ],
        ['year', 'region'],
      ),
    ).toEqual({
      keys: [
        { number: 0, key: { year: 2026, region: 'n' } },
        { number: 1, key: { year: 2026, region: 's' } },
      ],
      numbers: [0, 1, 0],
    });
  });

  it('gives no number to a key with a null in any column', () => {
    expect(
      numberKeys(
        [
          { a: 1, b: null },
          { a: null, b: 1 },
          { a: 1, b: 1 },
        ],
        ['a', 'b'],
      ),
    ).toEqual({ keys: [{ number: 0, key: { a: 1, b: 1 } }], numbers: [undefined, undefined, 0] });
  });

  it('gives equal dates and bytes one number', () => {
    expect(numbersOf([new Date(5), new Date(5), new Date(6)])).toEqual([0, 0, 1]);
    expect(numbersOf([new Uint8Array([1]), new Uint8Array([1]), new Uint8Array([2])])).toEqual([
      0, 0, 1,
    ]);
  });

  it('keeps apart text that differs only in case, which the database may find equal', () => {
    expect(numbersOf(['Ada', 'ada'])).toEqual([0, 1]);
  });

  it('keeps apart values of different types that have the same text, which a JSON column can hold', () => {
    expect(numbersOf([1, '1', 1n, true, 'true', new Uint8Array([0xab]), 'ab', '1'])).toEqual([
      0, 1, 2, 3, 4, 5, 6, 1,
    ]);
  });

  it('gives a value it cannot compare a number of its own', () => {
    expect(numbersOf([{ x: 1 }, { x: 1 }, [1]])).toEqual([0, 1, 2]);
  });
});
