import type { IndexColumn } from '@internal/sql-schema-ir/naming';
import { type } from 'arktype';
import { describe, expect, it } from 'vitest';
import { isAuthoredIndexInput } from '../src/index-naming';
import { Index } from '../src/ir/sql-index';
import { IndexSchema } from '../src/ir/storage-entry-schemas';
import { indexInputFromSerialized } from '../src/serialized-index';

function accepts(columns: unknown): boolean {
  const result = IndexSchema({ name: 'item_idx', unique: false, columns });
  return !(result instanceof type.errors);
}

describe('IndexSchema columns', () => {
  it('accepts a mixed array of bare and object columns', () => {
    expect(
      accepts([
        'a',
        { name: 'b', direction: 'desc' },
        { name: 'c', nulls: 'first' },
        { name: 'd', direction: 'asc', nulls: 'last' },
        { name: 'e', opclass: 'jsonb_path_ops' },
        { name: 'f', direction: 'desc', nulls: 'last', opclass: 'text_pattern_ops' },
      ]),
    ).toBe(true);
  });

  it('refuses an object column with only a name', () => {
    expect(accepts([{ name: 'a' }])).toBe(false);
  });

  it('refuses unknown keys on an object column', () => {
    expect(accepts([{ name: 'a', direction: 'desc', collate: 'C' }])).toBe(false);
  });

  it('refuses an operator class that is empty or not a string', () => {
    expect(accepts([{ name: 'a', opclass: '' }])).toBe(false);
    expect(accepts([{ name: 'a', opclass: 1 }])).toBe(false);
  });

  it('refuses an unknown direction or nulls value', () => {
    expect(accepts([{ name: 'a', direction: 'up' }])).toBe(false);
    expect(accepts([{ name: 'a', nulls: 'middle' }])).toBe(false);
  });
});

describe('index column hydration', () => {
  it('round-trips a mixed column array through the serialized form', () => {
    const columns = [
      'a',
      { name: 'b', direction: 'desc' as const, nulls: 'last' as const },
      { name: 'c', opclass: 'x_ops' },
    ];
    const index = Index.from(
      indexInputFromSerialized({ name: 'item_idx', columns, unique: false }),
    );
    expect(index.columns).toEqual(columns);
    expect(JSON.parse(JSON.stringify(index))).toEqual({
      name: 'item_idx',
      columns,
      unique: false,
    });
  });
});

describe('Index column shape', () => {
  it('refuses an object column with no option', () => {
    expect(() =>
      Index.from(
        indexInputFromSerialized({
          name: 'item_idx',
          columns: [{ name: 'a' } as unknown as IndexColumn],
          unique: false,
        }),
      ),
    ).toThrow(/column/);
  });
});

describe('isAuthoredIndexInput columns', () => {
  const base = { where: undefined, map: undefined, name: undefined };

  it('accepts a mixed column array', () => {
    expect(
      isAuthoredIndexInput({ ...base, columns: ['a', { name: 'b', direction: 'desc' }] }),
    ).toBe(true);
  });

  it('refuses an object column with only a name', () => {
    expect(isAuthoredIndexInput({ ...base, columns: [{ name: 'b' }] })).toBe(false);
  });
});
