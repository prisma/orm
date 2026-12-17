import { describe, expect, it } from 'vitest';
import { unorderedIndexColumns } from '../../src/core/migrations/index-column-ordering';

describe('unorderedIndexColumns', () => {
  it('returns bare columns as names', () => {
    expect(unorderedIndexColumns('item_idx', ['a', 'b'])).toEqual(['a', 'b']);
  });

  it('refuses an ordered column, naming the index and the column', () => {
    expect(() =>
      unorderedIndexColumns('item_idx', ['a', { name: 'price', direction: 'desc' }]),
    ).toThrow(
      'Index "item_idx" orders column "price", but the MySQL and MariaDB target does not support index column ordering yet.',
    );
  });

  it('refuses a column that only sets nulls', () => {
    expect(() => unorderedIndexColumns('item_idx', [{ name: 'a', nulls: 'first' }])).toThrow(
      /orders column "a"/,
    );
  });
});
