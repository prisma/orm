import type { MongoControlFamilyInstance } from '@internal/family-mongo/control';
import type { MongoRunnerDependencies } from '@internal/family-mongo/control-adapter';
import type {
  MigrationPlan,
  MigrationRunnerPerSpaceOptions,
} from '@internal/framework-components/control';
import { MongoNetworkError } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { mongoTargetDescriptor } from '../src/core/migrations/control-target';
import { createCollection } from '../src/core/migrations/migration-factories';
import { serializeMongoOps } from '../src/core/migrations/mongo-ops-serializer';
import { ALL_POLICY, makeContract, makeHarness, NOOP_SIGNATURE_OPS } from './mongo-runner-harness';

/** Dependencies with no members: the runner refuses the plan before it calls any. */
const noDependencies = {} as MongoRunnerDependencies;

const family = {
  createRunnerDependencies: () => noDependencies,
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

  it.each([
    { when: 'before the first space', readFailing: 1, signed: undefined, databaseUnchanged: true },
    {
      when: 'after the last space',
      readFailing: 2,
      signed: 'dest',
      databaseUnchanged: false,
    },
  ])(
    'says whether the database changed when the connection is lost $when',
    async ({ readFailing, signed, databaseUnchanged }) => {
      const lost = new MongoNetworkError('connection closed');
      let reads = 0;
      let signature: string | undefined;
      const harness = makeHarness({
        prismaCollectionOps: {
          ...NOOP_SIGNATURE_OPS,
          initSignature: async (_space, { storageHash }) => {
            signature = storageHash;
            return true;
          },
          readSignature: async () =>
            signature === undefined
              ? null
              : {
                  storageHash: signature,
                  profileHash: 'p',
                  invariants: [],
                  updatedAt: new Date(0),
                },
        },
      });
      const runner = mongoTargetDescriptor.migrations.createRunner({
        createRunnerDependencies: () => harness.deps,
        readAllSignatures: async () => {
          reads += 1;
          if (reads === readFailing) throw lost;
          return new Map();
        },
      } as unknown as MongoControlFamilyInstance);

      const result = await runner.execute({
        driver: {} as never,
        perSpaceOptions: [
          {
            space: 'app',
            plan: { ...plan, spaceId: 'app' },
            driver: {} as never,
            destinationContract: makeContract('dest'),
            policy: ALL_POLICY,
            frameworkComponents: [],
            migrationEdges: [
              { dirName: '001', migrationHash: 'h1', from: '', to: 'dest', operationCount: 1 },
            ],
            databasePolicies: {
              change: ['migrate'],
              dataProtection: {
                dataLoss: 'data-loss-forbidden',
                accessWidening: 'access-widening-forbidden',
              },
            },
            executionChecks: { prechecks: false, postchecks: false, idempotencyChecks: false },
          },
        ],
      });

      expect(result.assertNotOk()).toMatchObject({
        code: 'MIGRATION.EXECUTION_FAILED',
        message: "The run stopped while it read Prisma's own collections: connection closed",
        meta: { databaseUnchanged },
        cause: lost,
      });
      expect(signature).toBe(signed);
    },
  );
});
