import { ColumnRef, ProjectionItem } from '@internal/sql-relational-core/ast';
import { describe, expect, it } from 'vitest';
import type { KeyColumn } from '../../src/key-list';
import { numberKeys } from '../../src/statement-graph/number-keys';

const keyColumn = (name: string): KeyColumn => ({
  decoded: ProjectionItem.of(name, ColumnRef.of('t', name)),
  raw: ProjectionItem.of(`raw_${name}`, ColumnRef.of('t', name)),
});

const numbered = (rows: readonly (readonly [returned: unknown, decoded: unknown])[]) =>
  numberKeys(
    rows.map(([raw_a, a]) => ({ a, raw_a })),
    [keyColumn('a')],
  );
const sent = (returned: unknown, decoded: unknown) =>
  numbered([[returned, decoded]]).keys[0]?.values[0];
const numbersOf = (returned: readonly unknown[]) =>
  numbered(returned.map((value) => [value, value])).numbers;

describe('numberKeys', () => {
  it('numbers each different key of several columns once', () => {
    const row = (year: string, region: string) => ({ raw_year: year, raw_region: region });
    expect(
      numberKeys(
        [row('26', 'n'), row('26', 's'), row('26', 'n')],
        [keyColumn('year'), keyColumn('region')],
      ),
    ).toEqual({
      keys: [
        {
          number: 0,
          values: [
            { value: '26', encoded: true },
            { value: 'n', encoded: true },
          ],
        },
        {
          number: 1,
          values: [
            { value: '26', encoded: true },
            { value: 's', encoded: true },
          ],
        },
      ],
      numbers: [0, 1, 0],
    });
  });

  it('gives no number to a key with a null in any column', () => {
    expect(
      numberKeys(
        [
          { raw_a: '1', raw_b: null },
          { raw_a: null, raw_b: '1' },
        ],
        [keyColumn('a'), keyColumn('b')],
      ),
    ).toEqual({ keys: [], numbers: [undefined, undefined] });
  });

  it('compares what the driver returned, and its type', () => {
    expect(numbersOf(['Ada', 'ada', 'Ada', 1, '1', 1n, new Uint8Array([1, 2]), '1,2'])).toEqual([
      0, 1, 0, 2, 3, 4, 5, 6,
    ]);
    expect(numbersOf([new Uint8Array([1]), new Uint8Array([1]), new Uint8Array([11])])).toEqual([
      0, 0, 1,
    ]);
  });

  it('counts a JSON null, which only its codec reads as null', () => {
    expect(numbered([['null', null]])).toEqual({
      keys: [{ number: 0, values: [{ value: 'null', encoded: true }] }],
      numbers: [0],
    });
  });

  it('sends what the driver returned', () => {
    const date = new Date('2026-01-02T03:04:05.678Z');
    expect(sent('2026-01-02 03:04:05.678901+00', date)).toEqual({
      value: '2026-01-02 03:04:05.678901+00',
      encoded: true,
    });
  });

  it('sends an integer through its codec', () => {
    expect(sent('9007199254740993', 9007199254740993n)).toEqual({
      value: 9007199254740993n,
      encoded: false,
    });
    expect(sent('42', 42)).toEqual({ value: 42, encoded: false });
  });

  it.each([
    ['a decimal rounded to a safe integer', '9007199254740990.99', 9007199254740991],
    ['a decimal with zeros', '5.00', 5],
    ['negative zero', '-0', -0],
    ['a number with a fraction', '0.1', 0.1],
    ['an integer that is not safe', '9007199254740993', 9007199254740992],
  ])('does not trust the codec with %s', (_name, returned, decoded) => {
    expect(sent(returned, decoded)).toEqual({ value: returned, encoded: true });
  });
});
