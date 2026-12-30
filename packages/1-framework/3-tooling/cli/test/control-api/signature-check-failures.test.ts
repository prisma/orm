import type { FutureCase } from '@internal/utils/types';
import { describe, expect, it } from 'vitest';
import { mapSignatureCheckFailures } from '../../src/control-api/operations/signature-check-failures';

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
