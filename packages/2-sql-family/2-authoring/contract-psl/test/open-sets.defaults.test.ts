import type { BlockSymbol, FieldSymbol } from '@internal/psl-parser';
import type { PslSources } from '@internal/psl-parser/syntax';
import { describe, expect, it } from 'vitest';
import { resolveFieldTypeDescriptor } from '../src/psl-column-resolution';
import { blockOfAliasBase } from '../src/psl-named-type-resolution';

describe('defaults over sets a later release may add to', () => {
  it('treats a type resolution its own release cannot produce as a bug', () => {
    expect(() =>
      resolveFieldTypeDescriptor({
        field: { malformedType: false, node: { syntax: {} } } as unknown as FieldSymbol,
        resolution: { kind: '%future added value' },
        sources: {} as PslSources,
        entityLabel: 'Field "User.id"',
        diagnostics: [],
      } as unknown as Parameters<typeof resolveFieldTypeDescriptor>[0]),
    ).toThrow('The type of Field "User.id" resolved to a %future added value.');
  });

  it("gives a block base's block", () => {
    const block = { kind: 'block', name: 'Role' } as unknown as BlockSymbol;
    expect(blockOfAliasBase('Role', { kind: 'block', symbol: block })).toBe(block);
  });

  it('treats a type alias base its own release cannot produce as a bug', () => {
    expect(() => blockOfAliasBase('Role', { kind: '%future added value' })).toThrow(
      'Type alias "Role" has a base of kind "%future added value".',
    );
  });
});
