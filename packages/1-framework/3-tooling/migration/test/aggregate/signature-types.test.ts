import { describe, expect, it } from 'vitest';
import { contractHashAtSignature } from '../../src/aggregate/signature-types';
import { EMPTY_CONTRACT_HASH } from '../../src/constants';

describe('contractHashAtSignature', () => {
  it('is the marker storage hash when a marker exists', () => {
    expect(contractHashAtSignature({ storageHash: 'a'.repeat(64) })).toBe('a'.repeat(64));
  });

  it.each([null, undefined])('is the empty contract when the marker is %s', (marker) => {
    expect(contractHashAtSignature(marker)).toBe(EMPTY_CONTRACT_HASH);
  });
});
