import { describe, expect, it } from 'vitest';
import { SqlIndexIR } from '../src/ir/sql-index-ir';
import {
  computeIndexContentHash,
  defaultIndexName,
  type IndexColumn,
  indexColumnName,
  indexColumnWith,
  isIndexColumn,
} from '../src/naming';

function index(
  columns: readonly IndexColumn[],
  liveOpclasses?: readonly (string | undefined)[],
): SqlIndexIR {
  return new SqlIndexIR({
    liveOpclasses,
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
    { name: 'a', opclass: 'jsonb_path_ops' },
    { name: 'a', direction: 'desc', nulls: 'last', opclass: 'text_pattern_ops' },
  ])('accepts %j', (value) => {
    expect(isIndexColumn(value)).toBe(true);
  });

  it.each([
    { name: 'a' },
    { name: 'a', direction: 'up' },
    { name: 'a', nulls: 'middle' },
    { name: 'a', direction: 'desc', extra: true },
    { name: 'a', opclass: '' },
    { name: 'a', opclass: 1 },
    { direction: 'desc' },
    { name: 1, direction: 'desc' },
    1,
    null,
  ])('refuses %j', (value) => {
    expect(isIndexColumn(value)).toBe(false);
  });
});

describe('SqlIndexIR column shape', () => {
  it('refuses an object column with no option', () => {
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

describe('indexColumnWith', () => {
  it.each([
    [{}, 'a'],
    [{ direction: 'desc' }, { name: 'a', direction: 'desc' }],
    [{ nulls: 'first' }, { name: 'a', nulls: 'first' }],
    [{ opclass: 'x_ops' }, { name: 'a', opclass: 'x_ops' }],
    [
      { opclass: 'x_ops', nulls: 'last', direction: 'asc' },
      { name: 'a', direction: 'asc', nulls: 'last', opclass: 'x_ops' },
    ],
    [
      { opclass: 'x_ops', nulls: 'last' },
      { name: 'a', nulls: 'last', opclass: 'x_ops' },
    ],
  ] as const)('builds a column with %j', (options, expected) => {
    const column = indexColumnWith('a', {
      direction: undefined,
      nulls: undefined,
      opclass: undefined,
      ...options,
    });
    expect(JSON.stringify(column)).toBe(JSON.stringify(expected));
  });
});

describe('SqlIndexIR operator classes', () => {
  const stated = (opclass: string): IndexColumn => ({ name: 'a', opclass });

  it.each([
    ['no class, a live one', index(['a']), index(['a'], ['x_ops']), true],
    ['no class, a stated one', index(['a']), index([stated('x_ops')]), true],
    ['a class, the same live one', index([stated('x_ops')]), index(['a'], ['x_ops']), true],
    ['a class, another live one', index([stated('x_ops')]), index(['a'], ['y_ops']), false],
    ['a class, the same stated one', index([stated('x_ops')]), index([stated('x_ops')]), true],
    ['a class, another stated one', index([stated('x_ops')]), index([stated('y_ops')]), false],
    ['a class, none known', index([stated('x_ops')]), index(['a']), false],
  ] as const)('expecting %s: equal is %s', (_label, expected, actual, equals) => {
    expect(expected.isEqualTo(actual)).toBe(equals);
  });

  it('compares each class at its own position', () => {
    const expected = index(['a', { name: 'b', opclass: 'x_ops' }]);
    expect(expected.isEqualTo(index(['a', 'b'], ['y_ops', 'x_ops']))).toBe(true);
    expect(expected.isEqualTo(index(['a', 'b'], ['x_ops', 'y_ops']))).toBe(false);
  });

  it.each([
    [['a'], [stated('x_ops')], false],
    [[stated('x_ops')], ['a'], false],
    [[stated('x_ops')], [stated('x_ops')], true],
    [['a'], ['a'], true],
  ] as const)('with matching classes, %j and %j: equal is %s', (left, right, equals) => {
    expect(
      index(left).contentEquals(index(right), {
        columnPresence: 'matching',
        bodies: 'verbatim',
        opclasses: 'matching',
      }),
    ).toBe(equals);
  });

  it('keeps the live classes out of its JSON', () => {
    const live = index(['a'], ['x_ops']);
    expect(live.liveOpclasses).toEqual(['x_ops']);
    expect(JSON.stringify(live)).toBe(JSON.stringify(index(['a'])));
  });

  it.each([
    [index(['a'], ['y_ops']), 'but "y_ops" in the database.'],
    [index([stated('y_ops')]), 'but "y_ops" in the contract it is compared with.'],
    [index(['a']), 'but the contract it is compared with states none.'],
  ])('explains a different class by naming both', (actual, end) => {
    expect(index([stated('x_ops')]).explainMismatch(actual)).toEqual({
      text: `Column "a" of the index has the operator class "x_ops" in the contract, ${end}`,
      cause: 'differs',
    });
  });

  it('explains nothing when the classes agree or the index is missing', () => {
    const expected = index([stated('x_ops')]);
    expect(expected.explainMismatch(index(['a'], ['x_ops']))).toBeUndefined();
    expect(expected.explainMismatch(undefined)).toBeUndefined();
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

describe('computeIndexContentHash over operator classes', () => {
  it('hashes a class, alone and beside an ordering', () => {
    const hashes = [
      ['x'],
      [{ name: 'x', opclass: 'x_ops' }],
      [{ name: 'x', opclass: 'y_ops' }],
      [{ name: 'x', direction: 'desc' }],
      [{ name: 'x', direction: 'desc', opclass: 'x_ops' }],
    ].map((columns) =>
      computeIndexContentHash({ columns: columns as readonly IndexColumn[], unique: false }),
    );
    expect(new Set(hashes).size).toBe(hashes.length);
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
