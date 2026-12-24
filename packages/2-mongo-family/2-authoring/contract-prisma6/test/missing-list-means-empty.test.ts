import { fileURLToPath } from 'node:url';
import { applySpecifierDefaultControlPolicy } from '@internal/contract/apply-specifier-default-control-policy';
import type { Contract, ControlPolicy } from '@internal/contract/types';
import mongoFamilyPack from '@internal/family-mongo/pack';
import {
  collectionRootModelsOf,
  type MongoCollectionOptionsAuthoringInput,
  type MongoContract,
  missingListMeansEmpty,
  mongoModelsOf,
} from '@internal/mongo-contract';
import { mongoContract } from '@internal/mongo-contract-psl/provider';
import { mongoTestStack } from '@internal/mongo-contract-psl/test';
import {
  createContractAuthoringHelpers,
  defineContract,
  field,
  model,
} from '@internal/mongo-contract-ts/contract-builder';
import mongoTargetPack from '@internal/target-mongo/pack';
import { dirname, join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { loadPrisma6Schema, mongoSourceContext } from './support';

const parityDir = join(dirname(fileURLToPath(import.meta.url)), 'parity');
const { type } = createContractAuthoringHelpers({
  family: mongoFamilyPack,
  target: mongoTargetPack,
});

const POLICIES = Object.keys({
  managed: true,
  tolerated: true,
  external: true,
  observed: true,
} satisfies Record<ControlPolicy, true>) as ControlPolicy[];

/** One use of each option a collection takes. A new option fails to compile until it is added here. */
const OPTIONS = {
  capped: { capped: true, size: 4096 },
  size: { capped: true, size: 4096 },
  max: { capped: true, size: 4096, max: 10 },
  storageEngine: { storageEngine: { wiredTiger: {} } },
  indexOptionDefaults: { indexOptionDefaults: { storageEngine: { wiredTiger: {} } } },
  collation: { collation: { locale: 'en' } },
  timeseries: { timeseries: { timeField: 'at' } },
  clusteredIndex: { clusteredIndex: { key: { _id: 1 }, unique: true } },
  expireAfterSeconds: { expireAfterSeconds: 60, timeseries: { timeField: 'at' } },
  changeStreamPreAndPostImages: { changeStreamPreAndPostImages: { enabled: true } },
} satisfies Record<
  keyof MongoCollectionOptionsAuthoringInput,
  MongoCollectionOptionsAuthoringInput
>;

/** The collections of `contract` whose missing lists read as empty, whatever default policy the config gives it. */
function collectionsThatFill(contract: Contract): string[] {
  return [undefined, ...POLICIES].flatMap((policy) => {
    const applied = applySpecifierDefaultControlPolicy(contract, policy) as MongoContract;
    const collections = Object.keys(
      collectionRootModelsOf({ ...mongoModelsOf(applied.domain, 'unbound') }),
    );
    expect(collections).not.toEqual([]);
    return collections.filter((collection) => missingListMeansEmpty(applied, collection));
  });
}

describe('a missing list means an empty one', () => {
  it('in a contract read from a Prisma 6 schema', async () => {
    const loaded = await loadPrisma6Schema(join(parityDir, 'prisma6.prisma'));
    if (!loaded.ok) throw new Error(JSON.stringify(loaded.failure.diagnostics));
    expect(new Set(collectionsThatFill(loaded.value))).toEqual(new Set(['User', 'Post']));
  });

  it('in no contract from a Prisma 8 schema', async () => {
    const path = join(parityDir, 'prisma8.prisma');
    const loaded = await mongoContract(path, mongoTestStack).source.load(
      mongoSourceContext([path]),
    );
    if (!loaded.ok) throw new Error(JSON.stringify(loaded.failure.diagnostics));
    expect(collectionsThatFill(loaded.value)).toEqual([]);
  });

  it.each(Object.entries(OPTIONS))(
    'in no contract from TypeScript, under any policy, with the collection option %s or none',
    (_option, collectionOptions) => {
      for (const defaultControlPolicy of [undefined, ...POLICIES]) {
        for (const controlPolicy of [undefined, ...POLICIES]) {
          for (const options of [undefined, collectionOptions]) {
            const contract = defineContract({
              family: mongoFamilyPack,
              target: mongoTargetPack,
              ...(defaultControlPolicy === undefined ? {} : { defaultControlPolicy }),
              models: {
                Event: model('Event', {
                  collection: 'events',
                  fields: {
                    _id: field.scalar(type.ObjectId()),
                    at: field.scalar(type.DateTime()),
                    tags: field.scalar(type.String()).many(),
                  },
                  ...(controlPolicy === undefined ? {} : { controlPolicy }),
                  ...(options === undefined ? {} : { collectionOptions: options }),
                }),
              },
            });
            expect(collectionsThatFill(contract)).toEqual([]);
          }
        }
      }
    },
  );
});
