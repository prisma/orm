import { describe, expect, it } from 'vitest';
import { defaultIndexNulls, withoutDefaultNulls } from '../src/core/index-column-nulls';

describe('defaultIndexNulls', () => {
  it.each([
    [undefined, 'last'],
    ['asc', 'last'],
    ['desc', 'first'],
  ] as const)('gives %s the placement %s', (direction, nulls) => {
    expect(defaultIndexNulls(direction)).toBe(nulls);
  });
});

describe('withoutDefaultNulls', () => {
  it.each([
    ['a bare column', 'a', 'a'],
    [
      'a descending column with the default nulls',
      { name: 'a', direction: 'desc', nulls: 'first' },
      { name: 'a', direction: 'desc' },
    ],
    [
      'an ascending column with the default nulls',
      { name: 'a', direction: 'asc', nulls: 'last' },
      { name: 'a', direction: 'asc' },
    ],
    ['a column with only the default nulls', { name: 'a', nulls: 'last' }, 'a'],
    [
      'a descending column with other nulls',
      { name: 'a', direction: 'desc', nulls: 'last' },
      { name: 'a', direction: 'desc', nulls: 'last' },
    ],
    [
      'an ascending column with other nulls',
      { name: 'a', direction: 'asc', nulls: 'first' },
      { name: 'a', direction: 'asc', nulls: 'first' },
    ],
    [
      'a column with only other nulls',
      { name: 'a', nulls: 'first' },
      { name: 'a', nulls: 'first' },
    ],
    [
      'a descending column without nulls',
      { name: 'a', direction: 'desc' },
      { name: 'a', direction: 'desc' },
    ],
    [
      'an ascending column without nulls',
      { name: 'a', direction: 'asc' },
      { name: 'a', direction: 'asc' },
    ],
    [
      'a column with an operator class and the default nulls',
      { name: 'a', nulls: 'last', opclass: 'x_ops' },
      { name: 'a', opclass: 'x_ops' },
    ],
    [
      'a descending column with an operator class and the default nulls',
      { name: 'a', direction: 'desc', nulls: 'first', opclass: 'x_ops' },
      { name: 'a', direction: 'desc', opclass: 'x_ops' },
    ],
  ] as const)('keeps %s as the right shape', (_label, column, expected) => {
    expect(withoutDefaultNulls(column)).toEqual(expected);
  });
});
