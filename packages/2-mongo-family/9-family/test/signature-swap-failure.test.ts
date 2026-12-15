import type { ContractSignatureRecord } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import { signatureSwapFailure } from '../src/core/signature-swap-failure';

function signature(storageHash: string): ContractSignatureRecord {
  return {
    storageHash,
    profileHash: 'profile',
    contractJson: null,
    canonicalVersion: null,
    updatedAt: new Date(0),
    appTag: null,
    meta: {},
    invariants: [],
  };
}

describe('signatureSwapFailure', () => {
  it('reports a moved storage hash', () => {
    const found = signature('moved');

    expect(signatureSwapFailure(found, 'expected')).toEqual({ kind: 'storageHashMoved', found });
  });

  it('reports a deleted signature as a moved storage hash', () => {
    expect(signatureSwapFailure(null, 'expected')).toEqual({
      kind: 'storageHashMoved',
      found: null,
    });
  });

  it('reports a signature that holds the hash again, changed and changed back in between, as a changed signature', () => {
    const found = signature('expected');

    expect(signatureSwapFailure(found, 'expected')).toEqual({ kind: 'signatureChanged', found });
  });
});
