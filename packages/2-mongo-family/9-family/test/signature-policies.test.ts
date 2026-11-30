import type { ContractSignatureRecord } from '@internal/contract/types';
import { DEFAULT_DATABASE_POLICIES } from '@internal/framework-components/control';
import { describe, expect, it } from 'vitest';
import { signatureSwapFailure } from '../src/core/signature-policies';

function signature(storageHash: string, meta: Record<string, unknown>): ContractSignatureRecord {
  return {
    storageHash,
    profileHash: 'profile',
    contractJson: null,
    canonicalVersion: null,
    updatedAt: new Date(0),
    appTag: null,
    meta,
    invariants: [],
  };
}

describe('signatureSwapFailure', () => {
  it('reports a moved storage hash first, whatever the policies', () => {
    const found = signature('moved', { policies: 'strict' });

    expect(signatureSwapFailure(found, 'expected', DEFAULT_DATABASE_POLICIES)).toEqual({
      kind: 'storageHashMoved',
      found,
    });
  });

  it('reports a deleted signature as a moved storage hash', () => {
    expect(signatureSwapFailure(null, 'expected', DEFAULT_DATABASE_POLICIES)).toEqual({
      kind: 'storageHashMoved',
      found: null,
    });
  });

  it('reports a swap that guarded no policies, with the hash held, as a changed signature', () => {
    const found = signature('expected', { policies: { change: ['migrate'] } });

    expect(signatureSwapFailure(found, 'expected', undefined)).toEqual({
      kind: 'signatureChanged',
      found,
    });
  });

  it('reports the policies found when they moved and the hash held', () => {
    expect(
      signatureSwapFailure(
        signature('expected', { policies: { change: ['migrate'] } }),
        'expected',
        DEFAULT_DATABASE_POLICIES,
      ),
    ).toEqual({
      kind: 'policiesMoved',
      found: { ...DEFAULT_DATABASE_POLICIES, change: ['migrate'] },
    });
  });

  it('reports policies it cannot read when the hash held', () => {
    expect(
      signatureSwapFailure(
        signature('expected', { policies: 'strict' }),
        'expected',
        DEFAULT_DATABASE_POLICIES,
      ),
    ).toMatchObject({ kind: 'policiesUnreadable' });
  });

  it('reports a signature that holds both again, changed and changed back in between, as a changed signature', () => {
    const found = signature('expected', {});

    expect(signatureSwapFailure(found, 'expected', DEFAULT_DATABASE_POLICIES)).toEqual({
      kind: 'signatureChanged',
      found,
    });
  });
});
