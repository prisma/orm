import type { FutureCase } from '@internal/utils/types';
import { describe, expect, it } from 'vitest';
import { mapSignatureCheckFailures } from '../../src/control-api/operations/signature-check-failures';
import { chooseAction } from '../../src/utils/next-actions';

const LATER = 'later' as unknown as FutureCase;

describe('mapSignatureCheckFailures for a signature check result a later release adds', () => {
  it('treats a result its own release cannot produce as a bug', () => {
    expect(() =>
      mapSignatureCheckFailures(
        'app',
        { perSpace: new Map([['app', { kind: LATER }]]), orphanSignatures: [] },
        'migrations',
        undefined,
        'prisma.signatures',
      ),
    ).toThrow('The signature check gave a result of kind "later".');
  });
});

describe('the advice of mapSignatureCheckFailures', () => {
  it.each([
    [
      'an extension whose signature names another contract',
      { kind: 'hashMismatch', signatureHash: 'a'.repeat(64), expected: 'b'.repeat(64) },
      'Apply on-disk migrations under `migrations/audit/` to advance the contract signature, or remove the conflicting signature row.',
    ],
    [
      'a signature that lacks invariants',
      { kind: 'missingInvariants', missing: ['seeded', 'indexed'] },
      'Re-apply the migrations under `migrations/audit/` so the contract signature carries invariants: seeded, indexed.',
    ],
  ] as const)('says what to do about %s', (_, result, advice) => {
    const error = mapSignatureCheckFailures(
      'app',
      { perSpace: new Map([['audit', result]]), orphanSignatures: [] },
      'migrations',
      undefined,
      'prisma.signatures',
    );

    expect(error?.nextActions).toEqual([chooseAction(advice)]);
  });
});
