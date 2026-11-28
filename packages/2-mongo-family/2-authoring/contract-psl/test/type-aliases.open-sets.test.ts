import type { BlockSymbol } from '@internal/psl-parser';
import { describe, expect, it } from 'vitest';
import { blockOfAliasBase } from '../src/type-aliases';

describe('blockOfAliasBase', () => {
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
