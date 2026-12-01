import type { FutureCase } from '@internal/utils/types';
import { describe, expect, it } from 'vitest';
import { combineBranchEntries } from '../src/combine-branches';

const LATER = 'later' as unknown as FutureCase;

describe('the branches of a combine() include', () => {
  it('refuses a branch of a kind this version does not read', () => {
    expect(() => combineBranchEntries({ later: { kind: LATER } })).toThrow(
      expect.objectContaining({
        code: 'ORM.INCLUDE_INVALID',
        message:
          'include().combine() branch "later" is of kind "later", which this version does not read',
      }),
    );
  });
});
