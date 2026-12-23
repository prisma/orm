import { describe, expect, it } from 'vitest';
import { type Cube, formatCube, parseCube } from '../src/core/cube-text';

const spellings: readonly (readonly [Cube, string])[] = [
  [[1, 2, 3], '(1, 2, 3)'],
  [[], '()'],
  [[-0, 0], '(-0, 0)'],
  [[Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY], '(NaN, Infinity, -Infinity)'],
  [
    [1e-7, 1e21, 0.1, 5e-324, 1.7976931348623157e308],
    '(1e-7, 1e+21, 0.1, 5e-324, 1.7976931348623157e+308)',
  ],
  [{ from: [1, 2], to: [3, 4] }, '(1, 2),(3, 4)'],
  [{ from: [3, 4], to: [1, 2] }, '(3, 4),(1, 2)'],
];

describe('the text of a cube', () => {
  it.each(spellings)('writes and reads %j as %s', (value, text) => {
    expect(formatCube(value)).toBe(text);
    expect(parseCube(text)).toStrictEqual(value);
  });

  it('writes a box whose corners are equal as a point', () => {
    expect(formatCube({ from: [1, 2], to: [1, 2] })).toBe('(1, 2)');
    expect(parseCube('(1,2),(1,2)')).toEqual([1, 2]);
  });

  it.each([
    ['1,2', [1, 2]],
    [' ( 1 , 2 ) ', [1, 2]],
    ['[(1),(2)]', { from: [1], to: [2] }],
    ['(1e-07, +2, .5, 3.)', [1e-7, 2, 0.5, 3]],
    ['(inf, -infinity, nan)', [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN]],
  ] as const)('reads %j, a form PostgreSQL accepts', (text, value) => {
    expect(parseCube(text)).toEqual(value);
  });

  it.each([
    '',
    'a',
    '(1,)',
    '(1),(2,3)',
    '(1),(2),(3)',
    '(1',
    '0x10',
    '[]',
    '(1e999)',
    '(1e-999)',
    '[1,2]',
    '[(1)]',
  ])('refuses %j', (text) => {
    expect(parseCube(text)).toBeUndefined();
  });

  it('reads 100 dimensions and refuses 101, as PostgreSQL does', () => {
    const corner = (dimensions: number) => `(${Array(dimensions).fill(1).join(',')})`;

    expect(parseCube(corner(100))).toHaveLength(100);
    expect([parseCube(corner(101)), parseCube(`${corner(101)},${corner(101)}`)]).toEqual([
      undefined,
      undefined,
    ]);
  });
});
