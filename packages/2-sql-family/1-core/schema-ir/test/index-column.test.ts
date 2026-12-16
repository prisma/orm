import { describe, expect, it } from 'vitest';
import { SqlIndexIR } from '../src/ir/sql-index-ir';
import {
  computeIndexContentHash,
  defaultIndexName,
  type IndexColumn,
  indexColumnName,
  isIndexColumn,
} from '../src/naming';

function index(columns: readonly IndexColumn[]): SqlIndexIR {
  return new SqlIndexIR({
    naming: { kind: 'exact', name: 'item_idx' },
    columns,
    where: undefined,
    unique: false,
    type: undefined,
    options: undefined,
    annotations: undefined,
    dependsOn: undefined,
    partial: false,
  });
}

function equal(a: readonly IndexColumn[], b: readonly IndexColumn[]): boolean {
  return index(a).contentEquals(index(b), { columnPresence: 'matching', bodies: 'verbatim' });
}

describe('indexColumnName', () => {
  it('returns a bare column and an object column name', () => {
    expect(indexColumnName('a')).toBe('a');
    expect(indexColumnName({ name: 'b', direction: 'desc' })).toBe('b');
  });
});

describe('isIndexColumn', () => {
  it.each([
    'a',
    { name: 'a', direction: 'asc' },
    { name: 'a', direction: 'desc' },
    { name: 'a', nulls: 'first' },
    { name: 'a', direction: 'desc', nulls: 'last' },
  ])('accepts %j', (value) => {
    expect(isIndexColumn(value)).toBe(true);
  });

  it.each([
    { name: 'a' },
    { name: 'a', direction: 'up' },
    { name: 'a', nulls: 'middle' },
    { name: 'a', direction: 'desc', extra: true },
    { direction: 'desc' },
    { name: 1, direction: 'desc' },
    1,
    null,
  ])('refuses %j', (value) => {
    expect(isIndexColumn(value)).toBe(false);
  });
});

describe('SqlIndexIR column shape', () => {
  it('refuses an object column with neither direction nor nulls', () => {
    expect(() => index([{ name: 'a' } as unknown as IndexColumn])).toThrow(/column/);
  });

  it('keeps mixed columns as given', () => {
    expect(index(['a', { name: 'b', direction: 'desc' }]).columns).toEqual([
      'a',
      { name: 'b', direction: 'desc' },
    ]);
  });
});

describe('SqlIndexIR.contentEquals over columns', () => {
  it('treats asc and an absent direction as equal', () => {
    expect(equal([{ name: 'a', direction: 'asc' }], ['a'])).toBe(true);
    expect(equal(['a'], [{ name: 'a', direction: 'asc' }])).toBe(true);
  });

  it('treats desc and an absent direction as different', () => {
    expect(equal([{ name: 'a', direction: 'desc' }], ['a'])).toBe(false);
  });

  it('differs on nulls', () => {
    expect(equal([{ name: 'a', nulls: 'first' }], [{ name: 'a', nulls: 'last' }])).toBe(false);
    expect(equal([{ name: 'a', nulls: 'first' }], ['a'])).toBe(false);
  });

  it('differs on name', () => {
    expect(equal([{ name: 'a', direction: 'desc' }], [{ name: 'b', direction: 'desc' }])).toBe(
      false,
    );
  });

  it('compares position by position', () => {
    expect(
      equal(['a', { name: 'b', direction: 'desc' }], ['a', { name: 'b', direction: 'desc' }]),
    ).toBe(true);
    expect(equal(['a', 'b'], ['b', 'a'])).toBe(false);
  });
});

describe('computeIndexContentHash over columns', () => {
  it('hashes bare-string columns to the values the string-only code produced', () => {
    expect(computeIndexContentHash({ columns: ['a', 'b'], unique: false })).toBe('df71ac6a');
    expect(
      computeIndexContentHash({
        columns: ['a', 'b'],
        unique: true,
        type: 'gin',
        where: 'x > 1',
        options: { fillfactor: 70 },
      }),
    ).toBe('32664b67');
  });

  it('hashes an object column differently from the bare name', () => {
    expect(
      computeIndexContentHash({ columns: [{ name: 'x', direction: 'asc' }], unique: false }),
    ).not.toBe(computeIndexContentHash({ columns: ['x'], unique: false }));
  });
});

describe('computeIndexContentHash key order', () => {
  it('hashes an object column the same whatever its key order', () => {
    expect(
      computeIndexContentHash({
        columns: [{ direction: 'desc', nulls: 'last', name: 'x' }],
        unique: false,
      }),
    ).toBe(
      computeIndexContentHash({
        columns: [{ name: 'x', direction: 'desc', nulls: 'last' }],
        unique: false,
      }),
    );
  });
});

describe('defaultIndexName over columns', () => {
  it('uses column names only', () => {
    expect(defaultIndexName('item', ['a', { name: 'b', direction: 'desc' }])).toBe('item_a_b_idx');
  });
});
