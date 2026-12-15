import { isStructuredError } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import { parseMongoSignatureDoc } from '../src/core/signature-ledger';

describe('parseMongoSignatureDoc', () => {
  it('parses a valid signature doc', () => {
    const record = parseMongoSignatureDoc({
      _id: 'app',
      storageHash: 'sha256:abc',
      profileHash: 'sha256:def',
      invariants: ['inv'],
    });
    expect(record).toEqual({
      storageHash: 'sha256:abc',
      profileHash: 'sha256:def',
      updatedAt: expect.any(Date),
      invariants: ['inv'],
    });
  });

  it('throws CONTRACT.SIGNATURE_ROW_CORRUPT on an invalid signature doc', () => {
    let caught: unknown;
    try {
      parseMongoSignatureDoc({ _id: 'app' });
    } catch (err) {
      caught = err;
    }
    expect(isStructuredError(caught)).toBe(true);
    if (!isStructuredError(caught)) return;
    expect(caught.code).toBe('CONTRACT.SIGNATURE_ROW_CORRUPT');
    expect(caught.message).toMatch(/^Invalid contract signature document on prisma_signatures:/);
  });
});
