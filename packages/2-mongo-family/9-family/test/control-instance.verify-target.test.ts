import { createControlStack } from '@internal/framework-components/control';
import { blindCast } from '@internal/utils/casts';
import { describe, expect, it } from 'vitest';
import type {
  MongoControlAdapter,
  MongoControlAdapterDescriptor,
} from '../src/core/control-adapter';
import { mongoFamilyDescriptor } from '../src/core/control-descriptor';
import { createMongoFamilyInstance } from '../src/core/control-instance';
import { mongoContractJson } from './mongo-contract-json-fixture';
import { stubMongoTargetDescriptor } from './test-target-descriptor';

function instanceWithoutSignature() {
  const adapter: Partial<MongoControlAdapter<'mongo'>> = {
    signatureLocation: 'stub_signatures',
    readSignature: async () => null,
  };
  return createMongoFamilyInstance(
    createControlStack({
      family: mongoFamilyDescriptor,
      target: stubMongoTargetDescriptor,
      adapter: blindCast<MongoControlAdapterDescriptor<'mongo'>, 'a stub adapter descriptor'>({
        kind: 'adapter',
        id: 'mongo-adapter-stub',
        familyId: 'mongo',
        targetId: 'mongo',
        version: '0.0.1',
        create: () => adapter,
      }),
    }),
  );
}

const driver = blindCast<
  Parameters<ReturnType<typeof createMongoFamilyInstance>['verify']>[0]['driver'],
  'verify reads only the driver’s family and target'
>({ familyId: 'mongo', targetId: 'mongo' });

describe('verify of a MongoDB contract', () => {
  it('reports a target mismatch when the contract is for another target', async () => {
    const contract = mongoContractJson({});
    const result = await instanceWithoutSignature().verify({
      driver,
      contract,
      expectedTargetId: 'mongo-other',
      contractPath: 'contract.json',
    });
    expect(result).toMatchObject({
      ok: false,
      code: 'CONTRACT.TARGET_MISMATCH',
      target: { expected: 'mongo-other', actual: 'mongo' },
    });
  });

  it('reports no target mismatch when the contract is for the expected target', async () => {
    const contract = mongoContractJson({});
    const result = await instanceWithoutSignature().verify({
      driver,
      contract,
      expectedTargetId: 'mongo',
      contractPath: 'contract.json',
    });
    expect(result.code).not.toBe('CONTRACT.TARGET_MISMATCH');
  });
});
