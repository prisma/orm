import type { MongoControlFamilyInstance } from '@internal/family-mongo/control';
import type { MongoRunnerDependencies } from '@internal/family-mongo/control-adapter';
import {
  type DatabasePolicies,
  type MigrationPlan,
  type MigrationRunnerPerSpaceOptions,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import { describe, expect, it } from 'vitest';
import { mongoTargetDescriptor } from '../src/core/migrations/control-target';
import { createCollection } from '../src/core/migrations/migration-factories';
import { serializeMongoOps } from '../src/core/migrations/mongo-ops-serializer';

/** A family whose database gives `versionText`, and which has nothing else to call: a run that gets past the version and reads or writes anything throws. */
function familyOn(versionText: string | undefined): MongoControlFamilyInstance {
  const dependencies = {
    readDatabaseVersionText: async () => versionText,
  } as Partial<MongoRunnerDependencies>;
  return {
    createRunnerDependencies: () => dependencies,
  } as unknown as MongoControlFamilyInstance;
}

const plan: MigrationPlan = {
  targetId: 'mongo',
  spaceId: 'audit',
  destination: { storageHash: 'dest' },
  operations: JSON.parse(serializeMongoOps([createCollection('orders')])),
};

const perSpace = {
  space: 'audit',
  plan,
  driver: {},
  destinationContract: { storage: { storageHash: 'dest', namespaces: {} } },
  policy: { allowedOperationClasses: ['widening'] },
  frameworkComponents: [],
  migrationEdges: [],
} as unknown as MigrationRunnerPerSpaceOptions<'mongo', 'mongo'>;

describe('the Mongo target runner across spaces', () => {
  it('attributes a failure to the space whose plan failed, keeping its code and message', async () => {
    const runner = mongoTargetDescriptor.migrations.createRunner(familyOn('8.0.4'));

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
    const runner = mongoTargetDescriptor.migrations.createRunner(familyOn('8.0.4'));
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

describe('the Mongo target runner and the version of the server', () => {
  const policies = {
    change: ['migrate'],
    dataProtection: { dataLoss: 'no-data-loss', accessWidening: 'no-access-widening' },
  } as unknown as DatabasePolicies;

  it.each([
    {
      server: 'older than MongoDB 7.0.3',
      versionText: '6.0.27',
      message:
        'This release of Prisma requires MongoDB 7.0.3 or later. This database runs MongoDB 6.0.27. Upgrade the database to MongoDB 7.0.3 or later.',
      finding: {
        kind: 'older-than-supported',
        databaseVersion: '6.0.27',
        oldestSupported: '7.0.3',
      },
    },
    {
      server: 'that does not give its version',
      versionText: undefined,
      message:
        "Prisma could not read this database's MongoDB version, so it cannot check that the database provides what your contract requires. Check that the connection reaches a MongoDB database, and that db.runCommand({ buildInfo: 1 }) returns its version there.",
      finding: { kind: 'version-not-read', versionQuery: 'db.runCommand({ buildInfo: 1 })' },
    },
  ])(
    "refuses a server $server before it reads or writes any of Prisma's records",
    async ({ versionText, message, finding }) => {
      const result = await mongoTargetDescriptor.migrations
        .createRunner(familyOn(versionText))
        .execute({
          driver: {} as never,
          perSpaceOptions: [{ ...perSpace, databasePolicies: policies }],
          expectedDatabasePolicies: policies,
        });

      const failure = result.assertNotOk();
      expect({ code: failure.code, message: failure.message, meta: failure.meta }).toEqual({
        code: 'MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED',
        message,
        meta: {
          databaseCapabilitiesNotProvided: { database: 'MongoDB', findings: [finding] },
          failingSpace: 'audit',
          databaseUnchanged: true,
        },
      });
    },
  );

  it("gives the reason as the why for Prisma's own collections, whose failure the CLI sums up itself", async () => {
    const result = await mongoTargetDescriptor.migrations.createRunner(familyOn('6.0.27')).execute({
      driver: {} as never,
      perSpaceOptions: [{ ...perSpace, space: PRISMA_CONTRACT_SPACE_ID }],
    });

    expect(result.assertNotOk().why).toBe(
      'This release of Prisma requires MongoDB 7.0.3 or later. This database runs MongoDB 6.0.27. Upgrade the database to MongoDB 7.0.3 or later. The failed apply changed nothing.',
    );
  });
});
