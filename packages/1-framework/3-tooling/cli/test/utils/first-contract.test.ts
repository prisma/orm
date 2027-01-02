import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { describe, expect, it } from 'vitest';
import { signatureStateOf } from '../../src/utils/first-contract';

describe('what the signature of the application says to db init', () => {
  it.each([
    ['no signature', undefined, 'first-contract'],
    ['the empty contract after a rollback', EMPTY_CONTRACT_HASH, 'first-contract'],
    ['the contract of the run', 'this', 'signed-with-this-contract'],
    ['another contract', 'other', 'signed-with-another-contract'],
  ])('with %s', (_name, signatureHash, state) => {
    expect(signatureStateOf(signatureHash, 'this')).toBe(state);
  });
});
