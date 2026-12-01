import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { blindCast } from '@internal/utils/casts';
import { describe, expect, it } from 'vitest';
import type { SqlControlAdapter } from '../src/core/control-adapter';
import { createSqlFamilyInstance } from '../src/core/control-instance';
import { buildContract, FIXTURE_HASH, makeStack } from './control-instance-stack.helpers';

const PROFILE_HASH = 'fixture-profile-v1';

function instanceWithSignatureAtContract() {
  const adapter = {
    familyId: 'sql',
    targetId: 'postgres',
    signatureLocation: 'stub_signatures',
    async readSignature() {
      return {
        storageHash: FIXTURE_HASH,
        profileHash: PROFILE_HASH,
        meta: {},
        contractJson: null,
        updatedAt: new Date(),
        invariants: [],
      };
    },
  };
  return createSqlFamilyInstance(
    makeStack({
      createAdapter: () =>
        blindCast<SqlControlAdapter<string>, 'the stub implements only readSignature'>(adapter),
    }),
  );
}

const driver = blindCast<SqlControlDriverInstance<string>, 'the stub adapter never uses it'>({});

describe('verify against a database whose signature holds the contract’s hashes', () => {
  it('reports a target mismatch when the contract is for another target', async () => {
    const result = await instanceWithSignatureAtContract().verify({
      driver,
      contract: buildContract(),
      expectedTargetId: 'mysql',
      contractPath: 'contract.json',
    });
    expect(result).toMatchObject({
      ok: false,
      code: 'CONTRACT.TARGET_MISMATCH',
      contract: { storageHash: FIXTURE_HASH },
      signature: { storageHash: FIXTURE_HASH },
      target: { expected: 'mysql', actual: 'postgres' },
    });
  });

  it('reports no target mismatch when the contract is for the expected target', async () => {
    const result = await instanceWithSignatureAtContract().verify({
      driver,
      contract: buildContract(),
      expectedTargetId: 'postgres',
      contractPath: 'contract.json',
    });
    expect(result.code).not.toBe('CONTRACT.TARGET_MISMATCH');
  });
});
