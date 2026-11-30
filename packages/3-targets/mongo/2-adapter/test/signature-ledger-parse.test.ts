import { isStructuredError } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import { parseMongoSignatureDoc } from '../src/core/signature-ledger';

describe('parseMongoSignatureDoc', () => {
  it('parses a valid marker doc', () => {
    const record = parseMongoSignatureDoc({
      space: 'app',
      storageHash: 'sha256:abc',
      profileHash: 'sha256:def',
    });
    expect(record).toMatchObject({
      storageHash: 'sha256:abc',
      profileHash: 'sha256:def',
      contractJson: null,
    });
  });

  it('throws CONTRACT.SIGNATURE_ROW_CORRUPT on an invalid marker doc', () => {
    let caught: unknown;
    try {
      parseMongoSignatureDoc({ space: 'app' });
    } catch (err) {
      caught = err;
    }
    expect(isStructuredError(caught)).toBe(true);
    if (!isStructuredError(caught)) return;
    expect(caught.code).toBe('CONTRACT.SIGNATURE_ROW_CORRUPT');
    expect(caught.message).toMatch(/^Invalid marker doc on _prisma_migrations:/);
  });
});
