import { coreHash } from '@internal/contract/types';
import type { MongoControlFamilyInstance } from '@internal/family-mongo/control';
import {
  type MigrationPlan,
  type MigrationRunnerPerSpaceOptions,
  PRISMA_SPACE_ID,
} from '@internal/framework-components/control';
import {
  buildMongoNamespace,
  MongoCollection,
  type MongoContract,
  MongoStorage,
} from '@internal/mongo-contract';
import { MongoSchemaIR } from '@internal/mongo-schema-ir';
import { describe, expect, it } from 'vitest';
import { mongoTargetDescriptor } from '../src/core/migrations/control-target';
import { createCollection } from '../src/core/migrations/migration-factories';
import { serializeMongoOps } from '../src/core/migrations/mongo-ops-serializer';
import { MongoMigrationPlanner } from '../src/core/migrations/mongo-planner';

function contractWith(collection: string): MongoContract {
  return {
    target: 'mongo',
    targetFamily: 'mongo',
    profileHash: 'test-profile',
    requiredCapabilities: [],
    extensions: {},
    meta: {},
    roots: {},
    domain: { namespaces: {} },
    storage: new MongoStorage({
      storageHash: coreHash('test-storage'),
      namespaces: {
        __unbound__: buildMongoNamespace({
          id: '__unbound__',
          entries: { collection: { [collection]: new MongoCollection({}) } },
        }),
      },
    }),
  } as unknown as MongoContract;
}

function plan(collection: string, spaceId: string) {
  return new MongoMigrationPlanner().plan({
    spaceId,
    contract: contractWith(collection),
    schema: new MongoSchemaIR([], { fromDatabase: true }),
    policy: { allowedOperationClasses: ['additive', 'widening', 'destructive'] },
    fromContract: null,
    origin: null,
    statements: [],
    frameworkComponents: [],
    snapshotsImportPath: '../../snapshots',
  });
}

describe("collections of Prisma's names in a contract", () => {
  it.each([['prisma_signatures'], ['prisma_config'], ['prisma_ledger'], ['_prisma_migrations']])(
    'the planner refuses %s in the application space',
    (collection) => {
      expect(plan(collection, 'app')).toEqual({
        kind: 'failure',
        conflicts: [
          expect.objectContaining({
            kind: 'unsupportedOperation',
            summary: `Collection "${collection}" of this contract takes a name reserved for Prisma's own collections.`,
            why: expect.stringMatching(
              /changed none of the project's \w+\. If a database already has .*the Prisma release the project used before, as the upgrade instructions at https:.*, and not by hand.*Otherwise, map the model/,
            ),
          }),
        ],
      });
    },
  );

  it("the planner plans prisma_config in the Prisma space, whose contract declares Prisma's collections", () => {
    expect(plan('prisma_config', PRISMA_SPACE_ID).kind).toBe('success');
  });

  it('the runner refuses, before any space runs, a migration that declares one in another space', async () => {
    const commands: unknown[] = [];
    const family = {
      createRunnerDependencies: () => ({
        executeDdl: async (command: unknown) => {
          commands.push(command);
        },
      }),
    } as unknown as MongoControlFamilyInstance;
    const migrationPlan: MigrationPlan = {
      targetId: 'mongo',
      spaceId: 'audit',
      destination: { storageHash: 'dest' },
      operations: JSON.parse(serializeMongoOps([createCollection('prisma_config')])),
    };
    const perSpace = {
      space: 'audit',
      plan: migrationPlan,
      driver: {},
      destinationContract: contractWith('prisma_config'),
      policy: { allowedOperationClasses: ['additive'] },
      frameworkComponents: [],
      migrationEdges: [],
    } as unknown as MigrationRunnerPerSpaceOptions<'mongo', 'mongo'>;

    await expect(
      mongoTargetDescriptor.migrations
        .createRunner(family)
        .execute({ driver: {} as never, perSpaceOptions: [perSpace] }),
    ).rejects.toMatchObject({
      code: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
      meta: { space: 'audit', collection: 'prisma_config' },
    });
    expect(commands).toEqual([]);
  });
});
