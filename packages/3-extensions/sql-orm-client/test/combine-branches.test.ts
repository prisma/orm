import { describe, expect, it } from 'vitest';
import { combineBranchEntries } from '../src/combine-branches';

describe('the branches of a combine() include', () => {
  it('refuses a branch of a kind this version does not read', () => {
    expect(() => combineBranchEntries({ later: { kind: '%future added value' } })).toThrow(
      expect.objectContaining({
        code: 'ORM.INCLUDE_INVALID',
        message:
          'include().combine() branch "later" is of kind "%future added value", which this version does not read',
      }),
    );
  });
});
