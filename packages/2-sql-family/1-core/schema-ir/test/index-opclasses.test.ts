import { describe, expect, it } from 'vitest';
import { SqlIndexIR } from '../src/ir/sql-index-ir';
import {
  computeIndexContentHash,
  type IndexColumn,
  type IndexOpclasses,
  indexOpclassOf,
  isIndexOpclasses,
} from '../src/naming';

function index(
  columns: readonly IndexColumn[],
  opclasses?: IndexOpclasses,
  liveOpclasses?: readonly (string | undefined)[],
  rest: { readonly where?: string; readonly prefix?: string } = {},
): SqlIndexIR {
  return new SqlIndexIR({
    naming:
      rest.prefix === undefined
        ? { kind: 'exact', name: 'item_idx' }
        : { kind: 'wire', prefix: rest.prefix, hash: '0123abcd' },
    columns,
    opclasses,
    liveOpclasses,
    where: rest.where,
    unique: false,
    type: undefined,
    options: undefined,
    annotations: undefined,
    dependsOn: undefined,
    partial: false,
  });
}

const live = (...opclasses: readonly (string | undefined)[]) => index(['a'], undefined, opclasses);

describe('isIndexOpclasses', () => {
  const columns = ['a', { name: 'b', direction: 'desc' }] as const;

  it.each([{ a: 'x_ops' }, { b: 'x_ops' }, { a: 'x_ops', b: 'y_ops' }])('accepts %j', (value) => {
    expect(isIndexOpclasses(value, columns)).toBe(true);
  });

  it.each([{}, { c: 'x_ops' }, { a: '' }, { a: 1 }, ['x_ops'], 'x_ops', null])(
    'refuses %j',
    (value) => {
      expect(isIndexOpclasses(value, columns)).toBe(false);
    },
  );
});

describe('indexOpclassOf', () => {
  it('reads stated classes only, also for a column named like an object member', () => {
    expect(indexOpclassOf({ a: 'x_ops' }, 'a')).toBe('x_ops');
    expect(indexOpclassOf({ a: 'x_ops' }, 'constructor')).toBeUndefined();
    expect(indexOpclassOf(undefined, 'a')).toBeUndefined();
  });
});

describe('SqlIndexIR operator classes', () => {
  it('refuses a class for a column the index does not have, and an empty record', () => {
    expect(() => index(['a'], { b: 'x_ops' })).toThrow(/opclasses/);
    expect(() => index(['a'], {})).toThrow(/opclasses/);
  });

  it.each([
    ['no class, a live one', index(['a']), live('x_ops'), true],
    ['no class, a stated one', index(['a']), index(['a'], { a: 'x_ops' }), true],
    ['a class, the same live one', index(['a'], { a: 'x_ops' }), live('x_ops'), true],
    ['a class, another live one', index(['a'], { a: 'x_ops' }), live('y_ops'), false],
    [
      'a class, the same stated one',
      index(['a'], { a: 'x_ops' }),
      index(['a'], { a: 'x_ops' }),
      true,
    ],
    [
      'a class, another stated one',
      index(['a'], { a: 'x_ops' }),
      index(['a'], { a: 'y_ops' }),
      false,
    ],
    ['a class, none known', index(['a'], { a: 'x_ops' }), index(['a']), false],
  ] as const)('expecting %s', (_label, expected, actual, equals) => {
    expect(expected.isEqualTo(actual)).toBe(equals);
  });

  it('compares each class with the live one at the position of its column', () => {
    const expected = index(['a', { name: 'b', direction: 'desc' }], { b: 'x_ops' });
    const actual = (...opclasses: readonly string[]) =>
      index(['a', { name: 'b', direction: 'desc' }], undefined, opclasses);
    expect(expected.isEqualTo(actual('y_ops', 'x_ops'))).toBe(true);
    expect(expected.isEqualTo(actual('x_ops', 'y_ops'))).toBe(false);
  });

  it.each([
    [undefined, { a: 'x_ops' }, false],
    [{ a: 'x_ops' }, undefined, false],
    [{ a: 'x_ops' }, { a: 'x_ops' }, true],
    [undefined, undefined, true],
  ] as const)('with matching classes, %j and %j: equal is %s', (left, right, equals) => {
    expect(
      index(['a'], left).contentEquals(index(['a'], right), {
        columnPresence: 'matching',
        bodies: 'verbatim',
        opclasses: 'matching',
      }),
    ).toBe(equals);
  });

  it('keeps the live classes out of its JSON', () => {
    expect(live('x_ops').liveOpclasses).toEqual(['x_ops']);
    expect(JSON.stringify(live('x_ops'))).toBe(JSON.stringify(index(['a'])));
  });

  it.each([
    [live('y_ops'), 'but "y_ops" in the database.'],
    [index(['a'], { a: 'y_ops' }), 'but "y_ops" in the contract it is compared with.'],
    [index(['a']), 'but the contract it is compared with states none.'],
  ])('explains a different class by naming both', (actual, end) => {
    expect(index(['a'], { a: 'x_ops' }).explainMismatch?.(actual)).toEqual({
      text: `Column "a" of the index has the operator class "x_ops" in the contract, ${end}`,
      cause: 'differs',
    });
  });

  it('explains no class when the columns differ, because the column order is what is wrong', () => {
    const expected = index(['a', 'b'], { a: 'x_ops' });
    expect(expected.explainMismatch?.(index(['b', 'a'], undefined, ['y_ops', 'x_ops']))).toBe(
      undefined,
    );
    expect(index(['a', 'b'], { b: 'x_ops' }).explainMismatch?.(live('y_ops'))).toBeUndefined();
  });

  it('says that an INCLUDE column has no class in the database', () => {
    const actual = index(['a', 'b'], undefined, ['y_ops', undefined]);
    expect(index(['a', 'b'], { b: 'x_ops' }).explainMismatch?.(actual)).toEqual({
      text: 'Column "b" of the index has the operator class "x_ops" in the contract, but none in the database, where it is an INCLUDE column.',
      cause: 'differs',
    });
  });

  it('gives both the classes and the predicates when both differ, and never calls them equivalent', () => {
    const expected = index(['a'], { a: 'x_ops' }, undefined, { where: 'a IS NULL' });
    const actual = index(['a'], undefined, ['y_ops'], { where: '(a IS NULL)' });
    expect(expected.explainMismatch?.(actual)).toEqual({
      text: `Column "a" of the index has the operator class "x_ops" in the contract, but "y_ops" in the database. The contract's index has the predicate "a IS NULL", and the database's index has the predicate "(a IS NULL)".`,
      cause: 'differs',
    });
  });

  it('gives the class alone for a wire-named index, whose name commits to its predicate', () => {
    const expected = index(['a'], { a: 'x_ops' }, undefined, { where: 'a > 1', prefix: 'item' });
    const actual = index(['a'], undefined, ['y_ops'], { where: '(a > 1)' });
    expect(expected.explainMismatch?.(actual)).toEqual({
      text: 'Column "a" of the index has the operator class "x_ops" in the contract, but "y_ops" in the database.',
      cause: 'differs',
    });
  });

  it('explains nothing when the classes agree or the index is missing', () => {
    const expected = index(['a'], { a: 'x_ops' });
    expect(expected.explainMismatch?.(live('x_ops'))).toBeUndefined();
    expect(expected.explainMismatch?.(undefined)).toBeUndefined();
  });
});

describe('computeIndexContentHash over operator classes', () => {
  const hash = (opclasses?: IndexOpclasses) =>
    computeIndexContentHash({
      columns: ['a', 'b'],
      ...(opclasses === undefined ? {} : { opclasses }),
      unique: false,
    });

  it('is unchanged for an index that states none', () => {
    expect(hash()).toBe('df71ac6a');
  });

  it('covers the class and its column, whatever the order of the keys', () => {
    const hashes = [hash(), hash({ a: 'x_ops' }), hash({ a: 'y_ops' }), hash({ b: 'x_ops' })];
    expect(new Set(hashes).size).toBe(hashes.length);
    expect(hash({ b: 'y_ops', a: 'x_ops' })).toBe(hash({ a: 'x_ops', b: 'y_ops' }));
  });
});
