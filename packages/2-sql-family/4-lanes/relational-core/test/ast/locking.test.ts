import { describe, expect, it } from 'vitest';
import {
  lockIncompatible,
  lockOptionCapabilities,
  lockStrengthCapabilities,
  lockWaitPolicyOf,
  missingCapability,
} from '../../src/ast/locking';

describe('locking vocabulary', () => {
  it('maps each strength and option to its capability', () => {
    expect({ strengths: lockStrengthCapabilities, options: lockOptionCapabilities }).toEqual({
      strengths: {
        forUpdate: { db: { forUpdate: true } },
        forNoKeyUpdate: { db: { forNoKeyUpdate: true } },
        forShare: { db: { forShare: true } },
        forKeyShare: { db: { forKeyShare: true } },
      },
      options: {
        of: { db: { lockOf: true } },
        nowait: { db: { lockNowait: true } },
        skipLocked: { db: { lockSkipLocked: true } },
      },
    });
  });

  describe('missingCapability', () => {
    it('is undefined when the flag is reported', () => {
      expect(missingCapability({ db: { forUpdate: true } }, { db: { forUpdate: true } })).toBe(
        undefined,
      );
    });

    it.each([
      { capabilities: {} },
      { capabilities: { db: {} } },
      { capabilities: { db: { forUpdate: false } } },
      { capabilities: { conn: { forUpdate: true } } },
    ])('names the flag when capabilities are $capabilities', ({ capabilities }) => {
      expect(missingCapability(capabilities, { db: { forUpdate: true } })).toBe('db.forUpdate');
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
