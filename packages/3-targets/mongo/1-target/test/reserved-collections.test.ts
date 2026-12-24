import { coreHash } from '@internal/contract/types';
import type { MongoControlFamilyInstance } from '@internal/family-mongo/control';
import {
  type MigrationPlan,
  type MigrationRunnerPerSpaceOptions,
  PRISMA_CONTRACT_SPACE_ID,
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
        unbound: buildMongoNamespace({
          id: 'unbound',
          entries: { collection: { [collection]: new MongoCollection({}) } },
        }),
      },
    }),
  } as unknown as MongoContract;
}

function plan(collection: string, spaceId: string, fromContract: MongoContract | null = null) {
  return new MongoMigrationPlanner().plan({
    spaceId,
    contract: contractWith(collection),
    schema: new MongoSchemaIR([], { fromDatabase: true, databaseVersionText: '8.0.4' }),
    policy: { allowedOperationClasses: ['additive', 'widening', 'destructive'] },
    fromContract,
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
            kind: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
            summary: `Collection "${collection}" of this contract takes a name reserved for Prisma's own collections.`,
            why: expect.stringMatching(
              /changed none of the project's \w+\. If the contract a database is at maps a model to \w+ ".+", rename it through a migration planned and applied with the Prisma release the project used before, as the upgrade instructions at https:.*, and not by hand.*Otherwise, map the model.*that the application created itself, rename it by hand first/,
            ),
          }),
        ],
      });
    },
  );

  it('the planner sends a collection the starting contract already maps through a migration with the earlier release, and not by hand', () => {
    const result = plan('prisma_config', 'app', contractWith('prisma_config'));

    const why = result.kind === 'failure' ? result.conflicts[0]?.why : undefined;
    expect(why).toMatch(
      /The contract the plan starts from already maps a model to collection "prisma_config".*rename it through a migration planned and applied with the Prisma release the project used before/,
    );
    expect(why).not.toContain('renameCollection(');
  });

  it('the planner lets a collection the starting contract does not map be renamed by hand', () => {
    const result = plan('prisma_config', 'app', contractWith('orders'));

    const why = result.kind === 'failure' ? result.conflicts[0]?.why : undefined;
    expect(why).toMatch(
      /The contract the plan starts from maps no model to collection "prisma_config", so map the model to another collection name.*db\.prisma_config\.renameCollection\(<new name>\)/,
    );
    expect(why).not.toContain('Prisma release the project used before');
  });

  it("the planner plans prisma_config in the Prisma contract space, whose contract declares Prisma's collections", () => {
    expect(plan('prisma_config', PRISMA_CONTRACT_SPACE_ID).kind).toBe('success');
  });

  it('the runner refuses, before any space runs, a migration that declares one in another space', async () => {
    const commands: unknown[] = [];
    const family = {
      createRunnerDependencies: () => ({
        executeDdl: async (command: unknown) => {
          commands.push(command);
        },
        readDatabaseVersionText: async () => '8.0.4',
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
      meta: { spaceId: 'audit', collection: 'prisma_config' },
    });
    expect(commands).toEqual([]);
  });
});
