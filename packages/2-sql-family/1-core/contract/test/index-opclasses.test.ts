import { type } from 'arktype';
import { describe, expect, it } from 'vitest';
import { isAuthoredIndexInput, lowerAuthoredIndex } from '../src/index-naming';
import { Index } from '../src/ir/sql-index';
import { IndexSchema } from '../src/ir/storage-entry-schemas';
import { indexInputFromSerialized, type SerializedIndex } from '../src/serialized-index';

const stored = { name: 'doc_idx', unique: false, columns: ['tags', 'title'] } as const;

describe('IndexSchema opclasses', () => {
  const accepts = (opclasses: unknown) =>
    !(IndexSchema({ ...stored, opclasses }) instanceof type.errors);

  it('accepts a class for a column, and refuses one that is empty or not a string', () => {
    expect(accepts({ tags: 'jsonb_path_ops' })).toBe(true);
    expect(accepts({ tags: '' })).toBe(false);
    expect(accepts({ tags: 1 })).toBe(false);
  });
});

describe('a stored index with opclasses', () => {
  const hydrate = (index: object) =>
    Index.from(indexInputFromSerialized(index as unknown as SerializedIndex));

  it('round-trips', () => {
    const index = { ...stored, opclasses: { title: 'text_pattern_ops' } };
    expect(JSON.parse(JSON.stringify(hydrate(index)))).toEqual(index);
  });

  it('is refused when a key is not a column of the index, or the record is empty', () => {
    expect(() => hydrate({ ...stored, opclasses: { slug: 'x_ops' } })).toThrow(
      /Index "doc_idx": opclasses must give an operator class/,
    );
    expect(() => hydrate({ ...stored, opclasses: {} })).toThrow(/opclasses/);
  });

  it('is refused on an expression index', () => {
    expect(() =>
      hydrate({
        name: 'doc_idx',
        unique: false,
        expression: 'lower(title)',
        opclasses: { title: 'x_ops' },
      }),
    ).toThrow(/an expression index has no opclasses/);
  });
});

describe('an authored index with opclasses', () => {
  const authored = {
    columns: ['tags'],
    opclasses: { tags: 'jsonb_path_ops' },
    where: undefined,
    unique: undefined,
    type: undefined,
    options: undefined,
  } as const;

  it('keeps them under an exact and a derived name, and hashes them into the latter', () => {
    const exact = lowerAuthoredIndex('doc', { ...authored, map: 'doc_tags', name: undefined });
    const wire = lowerAuthoredIndex('doc', { ...authored, map: undefined, name: 'doc_tags' });
    const without = lowerAuthoredIndex('doc', {
      ...authored,
      opclasses: undefined,
      map: undefined,
      name: 'doc_tags',
    });
    expect([exact.opclasses, wire.opclasses]).toEqual([authored.opclasses, authored.opclasses]);
    expect(wire.naming).not.toEqual(without.naming);
    expect(without).not.toHaveProperty('opclasses');
  });

  it('is recognised only when each class belongs to a column', () => {
    const input = { ...authored, map: undefined, name: undefined };
    expect(isAuthoredIndexInput(input)).toBe(true);
    expect(isAuthoredIndexInput({ ...input, opclasses: { title: 'x_ops' } })).toBe(false);
    expect(isAuthoredIndexInput({ ...input, columns: undefined, expression: 'lower(title)' })).toBe(
      false,
    );
  });
});
