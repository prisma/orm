import { describe, expect, it } from 'vitest';
import type { BlockSymbol } from '../src/symbol-table';
import { blockOfAliasBase } from '../src/type-aliases';

describe('blockOfAliasBase', () => {
  it("gives a block base's block", () => {
    const block = { kind: 'block', name: 'Role' } as unknown as BlockSymbol;
    expect(blockOfAliasBase('Role', { kind: 'block', symbol: block })).toBe(block);
  });

  it('treats a base its own release cannot produce as a bug', () => {
    expect(() => blockOfAliasBase('Role', { kind: '%future added value' })).toThrow(
      'Type alias "Role" has a base of kind "%future added value".',
    );
  });
});
