import { describe, expect, it } from 'vitest';
import {
  lockIncompatible,
  lockOptionCapabilities,
  lockStrengthCapabilities,
  lockWaitPolicyOf,
} from '../../src/ast/locking';

describe('locking vocabulary', () => {
  it('maps each strength and option to its capability key', () => {
    expect({ strengths: lockStrengthCapabilities, options: lockOptionCapabilities }).toEqual({
      strengths: {
        forUpdate: 'db.forUpdate',
        forNoKeyUpdate: 'db.forNoKeyUpdate',
        forShare: 'db.forShare',
        forKeyShare: 'db.forKeyShare',
      },
      options: {
        of: 'db.lockOf',
        nowait: 'db.lockNowait',
        skipLocked: 'db.lockSkipLocked',
      },
    });
  });

  describe('lockWaitPolicyOf', () => {
    it.each([
      { options: undefined, policy: undefined },
      { options: {}, policy: undefined },
      { options: { nowait: true }, policy: 'nowait' },
      { options: { skipLocked: true }, policy: 'skipLocked' },
    ] as const)('$options gives $policy', ({ options, policy }) => {
      expect(lockWaitPolicyOf('forUpdate', options)).toBe(policy);
    });

    it('refuses nowait with skipLocked', () => {
      expect(() => lockWaitPolicyOf('forShare', { nowait: true, skipLocked: true })).toThrow(
        expect.objectContaining({
          code: 'ORM.ARGUMENT_INVALID',
          message: 'forShare() takes nowait or skipLocked, not both',
          meta: { method: 'forShare' },
        }),
      );
    });
  });

  it('lockIncompatible carries the conflict in meta', () => {
    expect(lockIncompatible('includeRefinement', 'message')).toEqual(
      expect.objectContaining({
        name: 'StructuredError',
        code: 'ORM.LOCK_INCOMPATIBLE',
        message: 'message',
        meta: { conflict: 'includeRefinement' },
      }),
    );
  });
});
