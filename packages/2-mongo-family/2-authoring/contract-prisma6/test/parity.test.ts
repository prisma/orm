import { fileURLToPath } from 'node:url';
import { computeStorageHash } from '@internal/contract/hashing';
import { normalizeMongoStorage } from '@internal/mongo-contract/normal-form';
import { deriveContractValidators } from '@internal/mongo-contract/test';
import { mongoContract } from '@internal/mongo-contract-psl/provider';
import { mongoTestStack } from '@internal/mongo-contract-psl/test';
import { mongoTargetDescriptor } from '@internal/target-mongo/control';
import { dirname, join } from 'pathe';
import { describe, expect, it } from 'vitest';
import {
  loadPrisma6Schema,
  mongoSourceContext,
  mongoStack,
  serializeMongoContract,
} from './support';

const parityDir = join(dirname(fileURLToPath(import.meta.url)), 'parity');

type SerializedContract = {
  readonly storage: {
    readonly storageHash: string;
    readonly namespaces: Record<
      string,
      {
        readonly id: string;
        readonly entries: { readonly collection: Record<string, Record<string, unknown>> };
      }
    >;
  };
} & Record<string, unknown>;

/** The contract without its collection validators, which the Prisma 6 reader never emits, and without the storage hash they feed. */
function withoutValidators(contract: SerializedContract) {
  const namespaces = Object.fromEntries(
    Object.entries(contract.storage.namespaces).map(([id, namespace]) => [
      id,
      {
        ...namespace,
        entries: {
          ...namespace.entries,
          collection: Object.fromEntries(
            Object.entries(namespace.entries.collection).map(
              ([name, { validator: _, ...rest }]) => [name, rest],
            ),
          ),
        },
      },
    ]),
  );
  const { storageHash: _, ...storage } = contract.storage;
  return { ...contract, storage: { ...storage, namespaces } };
}

async function loadBoth() {
  const prisma6Path = join(parityDir, 'prisma6.prisma');
  const prisma8Path = join(parityDir, 'prisma8.prisma');
  const fromPrisma6 = await loadPrisma6Schema(prisma6Path);
  const fromPrisma8 = await mongoContract(prisma8Path, mongoTestStack).source.load(
    mongoSourceContext([prisma8Path]),
  );
  if (!fromPrisma6.ok) throw new Error(JSON.stringify(fromPrisma6.failure.diagnostics));
  if (!fromPrisma8.ok) throw new Error(JSON.stringify(fromPrisma8.failure.diagnostics));
  return {
    prisma6: serializeMongoContract(fromPrisma6.value) as SerializedContract,
    prisma8: serializeMongoContract(fromPrisma8.value) as SerializedContract,
  };
}

describe('Prisma 6 reader parity with Prisma 8 Mongo PSL', () => {
  it('gives the at-a-glance model the contract Prisma 8 PSL gives its equivalent, validators apart', async () => {
    const { prisma6, prisma8 } = await loadBoth();

    expect(prisma6['execution']).toBeDefined();
    expect(withoutValidators(prisma6)).toEqual(withoutValidators(prisma8));

    const prisma8WithoutValidators = withoutValidators(prisma8).storage;
    expect(prisma6.storage.storageHash).not.toBe(prisma8.storage.storageHash);
    expect(prisma6.storage.storageHash).toBe(
      computeStorageHash({
        storage: prisma8WithoutValidators,
        normalizeStorage: normalizeMongoStorage,
      }),
    );
  });

  it('holds what deriveContractValidators needs to give the validators of the Prisma 8 contract', async () => {
    const { prisma6, prisma8 } = await loadBoth();
    const { contractSerializer } = mongoTargetDescriptor;
    const validators = deriveContractValidators(contractSerializer.deserializeContract(prisma6), {
      codecLookup: mongoStack.codecLookup,
      dataTypeLookup: mongoStack.dataTypes.lookup,
    });
    const validatorsIn = (contract: SerializedContract) =>
      Object.values(contract.storage.namespaces).flatMap(({ entries }) =>
        Object.entries(entries.collection).flatMap(([name, { validator }]) =>
          validator === undefined ? [] : [[name, validator] as const],
        ),
      );

    expect(validatorsIn(prisma6)).toEqual([]);
    expect(validatorsIn(prisma8).map(([name]) => name)).toEqual(['User', 'Post']);
    expect(JSON.parse(JSON.stringify(validators))).toEqual(
      Object.fromEntries(validatorsIn(prisma8)),
    );
  });
});
