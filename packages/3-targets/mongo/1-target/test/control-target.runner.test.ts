import type { MongoControlFamilyInstance } from '@internal/family-mongo/control';
import type { MongoRunnerDependencies } from '@internal/family-mongo/control-adapter';
import type {
  MigrationPlan,
  MigrationRunnerPerSpaceOptions,
} from '@internal/framework-components/control';
import { describe, expect, it } from 'vitest';
import { mongoTargetDescriptor } from '../src/core/migrations/control-target';
import { createCollection } from '../src/core/migrations/migration-factories';
import { serializeMongoOps } from '../src/core/migrations/mongo-ops-serializer';

/** The runner refuses the plan before it calls anything but this. */
const dependencies = {
  prismaCollectionOps: { readUnfinishedMigration: async () => ({ kind: 'none' }) },
} as unknown as MongoRunnerDependencies;

const family = {
  createRunnerDependencies: () => dependencies,
} as unknown as MongoControlFamilyInstance;

const plan: MigrationPlan = {
  targetId: 'mongo',
  spaceId: 'audit',
  destination: { storageHash: 'dest' },
  operations: JSON.parse(serializeMongoOps([createCollection('orders')])),
};

describe('the Mongo target runner across spaces', () => {
  it('attributes a failure to the space whose plan failed, keeping its code and message', async () => {
    const runner = mongoTargetDescriptor.migrations.createRunner(family);
    const perSpace = {
      space: 'audit',
      plan,
      driver: {},
      destinationContract: { storage: { storageHash: 'dest', namespaces: {} } },
      policy: { allowedOperationClasses: ['widening'] },
      frameworkComponents: [],
      migrationEdges: [
        { dirName: '', migrationHash: 'dest', from: '', to: 'dest', operationCount: 1 },
      ],
    } as unknown as MigrationRunnerPerSpaceOptions<'mongo', 'mongo'>;

    const result = await runner.execute({
      driver: {} as never,
      perSpaceOptions: [perSpace],
    });

    const failure = result.assertNotOk();
    expect({
      code: failure.code,
      message: failure.message,
      failingSpace: failure.meta.failingSpace,
      databaseUnchanged: failure.meta.databaseUnchanged,
    }).toEqual({
      code: 'MIGRATION.POLICY_VIOLATION',
      message:
        'Operation collection.orders.create has class "additive" which is not allowed by policy.',
      failingSpace: 'audit',
      databaseUnchanged: true,
    });
  });

  it('refuses an operation of a later space before the first space runs', async () => {
    const runner = mongoTargetDescriptor.migrations.createRunner(family);
    const started: string[] = [];
    const [operation] = plan.operations;
    const spaceWith = (space: string, operations: readonly unknown[]) =>
      ({
        space,
        plan: { ...plan, spaceId: space, operations },
        driver: {},
        destinationContract: { storage: { storageHash: 'dest', namespaces: {} } },
        policy: { allowedOperationClasses: ['additive'] },
        frameworkComponents: [],
        migrationEdges: [],
        callbacks: { onOperationStart: () => started.push(space) },
      }) as unknown as MigrationRunnerPerSpaceOptions<'mongo', 'mongo'>;

    await expect(
      runner.execute({
        driver: {} as never,
        perSpaceOptions: [
          spaceWith('audit', [operation]),
          spaceWith('app', [{ ...operation, valueFormat: 'unknown' }]),
        ],
      }),
    ).rejects.toMatchObject({
      code: 'MIGRATION.INVALID_OPERATION_ENTRY',
      meta: { operationId: 'collection.orders.create', path: 'valueFormat' },
    });
    expect(started).toEqual([]);
  });
});
