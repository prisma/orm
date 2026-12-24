import { describe, expect, it } from 'vitest';
import { indexColumnList } from '../../src/core/migrations/index-column-ordering';

describe('indexColumnList', () => {
  it('writes bare columns as quoted names', () => {
    expect(indexColumnList('item_idx', ['a', 'b'])).toBe('`a`, `b`');
  });

  it('writes the direction a column states after its name', () => {
    expect(
      indexColumnList('item_idx', [
        'a',
        { name: 'b', direction: 'desc' },
        { name: 'c', direction: 'asc' },
      ]),
    ).toBe('`a`, `b` DESC, `c` ASC');
  });

  it('refuses a column that orders nulls, naming the index, the column and the target', () => {
    expect(() =>
      indexColumnList('item_idx', ['a', { name: 'price', direction: 'desc', nulls: 'first' }]),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.INDEX_INVALID',
        message:
          'Index "item_idx" orders nulls in column "price", but MySQL and MariaDB cannot order nulls in an index.',
        why: 'MySQL and MariaDB have no NULLS FIRST or NULLS LAST for an index column: nulls sort first in an ascending column and last in a descending one.',
        fix: 'Remove `nulls` from column "price" of index "item_idx".',
        meta: { indexName: 'item_idx', column: 'price' },
      }),
    );
  });

  it('refuses a column with an operator class, naming the index, the column and the target', () => {
    expect(() =>
      indexColumnList('item_idx', ['a', { name: 'title', opclass: 'text_pattern_ops' }]),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.INDEX_INVALID',
        message:
          'Index "item_idx" gives column "title" the operator class "text_pattern_ops", but MySQL and MariaDB have no operator classes.',
        meta: { indexName: 'item_idx', column: 'title', opclass: 'text_pattern_ops' },
      }),
    );
  });

  it('refuses a column that sets nulls without a direction', () => {
    expect(() => indexColumnList('item_idx', [{ name: 'a', nulls: 'last' }])).toThrow(
      'Index "item_idx" orders nulls in column "a", but MySQL and MariaDB cannot order nulls in an index.',
    );
  });
});
