import { DEFAULT_DATABASE_POLICIES } from '@internal/framework-components/control';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { describe, expect, it } from 'vitest';
import { createCollection } from '../src/core/migrations/migration-factories';
import {
  ALL_POLICY,
  execute,
  executeFromMigrationDirectory,
  failureFields,
  makeContract,
  makeHarness,
  makePlan,
  rememberingSignatureOps,
  SIGNED_AT_START,
  synthEdges,
} from './mongo-runner-harness';

const FIRST_TWO_WAYS =
  "This migration's ops.json was written before a creation had an after-check, so the runner cannot tell whether an earlier run of this migration made collection orders. If no other database has finished this migration, run its migration.ts with node, which writes its ops.json again with the after-check and changes the migration's hash, then run the command again: the creation is then skipped if orders has the options the createCollection call of this migration's migration.ts sets, and no validator, since that call sets none. Drop orders only if it holds nothing you need, even when an earlier run of this command created it: an operation of that run may have moved documents into it from a collection it then deleted them from, and those documents are only in orders. After you drop it, run the command that stopped again, as you ran it; operations that already ran are skipped.";
const EXTENSION_FIRST_TWO_WAYS =
  "This migration's ops.json was written before a creation had an after-check, so the runner cannot tell whether an earlier run of this migration made collection orders. This migration belongs to an extension, so only a new version of the extension can write its ops.json again. Drop orders only if it holds nothing you need, even when an earlier run of this command created it: an operation of that run may have moved documents into it from a collection it then deleted them from, and those documents are only in orders. After you drop it, run the command that stopped again, as you ran it; operations that already ran are skipped.";
const SECTION =
  'Follow every step under "Moving a MongoDB collection aside" in the error reference for MIGRATION.PRECHECK_FAILED, which keep the documents until the copy back is checked.';
const MOVED_ASIDE = (to: string) =>
  `If orders holds documents you need, you can keep them by moving the collection aside: stop the application's writes to it until every step is done, move it to orders_kept, run db migrate --to ${to} so this migration creates orders with its options, apply to the documents in orders_kept the changes that the operations after the create make, and copy them back. ${SECTION}`;
const EXTENSION_MOVED_ASIDE = `If orders holds documents you need, you can keep them by moving the collection aside: stop the application's writes to it until every step is done, move it to orders_kept, run the command again so this migration creates orders with its options, apply to the documents in orders_kept the changes that the operations after the create make, and copy them back. Follow every step under "Moving a MongoDB collection aside" in the error reference for MIGRATION.PRECHECK_FAILED, with its part for an extension's migration, which keep the documents until the copy back is checked.`;
const NEXT_STOP =
  'The next run may stop at another create in the same state, in this migration or in another migration it applies; the same steps apply to it.';
const SIGNED_BY_HAND =
  "Or, without moving the documents, leave the migration as it is: apply by hand the operations of this migration that did not run; then run db sign with the name of this migration's directory, with the same --db and --config as this command, and with --no-advance-ref unless this is your development database. db sign checks the collections, their validators and their indexes against the contract this migration leads to, not the documents, so first check yourself that the documents are as the operations you applied leave them. It then records the database at that contract, so the next run starts after this migration. migration status then shows the database as up to date, but does not mark this migration as applied, since no run of it is recorded.";

const NEXT_START = (migration: string) =>
  `The database is recorded at contract empty, so the next run starts at migration "${migration}" again. The failed apply changed nothing.`;

const BOTH_WITHOUT_OPTIONS =
  'The database has collection orders without options, and this migration creates it without options.';
const NEXT_RUN =
  'The next run starts at the first op of this migration; operations that already ran are skipped.';
const DROP_STEP = 'If orders holds nothing you need, drop it, and run the command again';

function stepsOf(result: Awaited<ReturnType<typeof executeFromMigrationDirectory>>) {
  return result.assertNotOk().nextActions?.map(({ label }) => label);
}

async function executeUnderChange(change: readonly ('migrate' | 'reconcile')[], spaceId?: string) {
  const harness = makeHarness({ signed: true });
  harness.inspectionExecutor.collections = [{ name: 'orders' }];
  const plan = {
    ...makePlan([{ ...createCollection('orders'), postcheck: [] }]),
    ...ifDefined('spaceId', spaceId),
  };
  const [edge] = synthEdges(plan);
  if (edge === undefined) throw new Error('synthEdges made no edge');
  return harness.runner.execute({
    plan,
    migrationEdges: [{ ...edge, dirName: '20261127T0000_orders', operationCount: 1 }],
    destinationContract: makeContract('dest'),
    policy: ALL_POLICY,
    frameworkComponents: [],
    policiesInForce: { ...DEFAULT_DATABASE_POLICIES, change },
  });
}

describe('MongoMigrationRunner, a create whose collection already exists', () => {
  it('says the runner did not compare the options, and that only postchecks and idempotency checks skip the create, when they are off', async () => {
    const harness = makeHarness({ signed: true });
    harness.inspectionExecutor.collections = [{ name: 'orders' }];

    const result = await executeFromMigrationDirectory(
      harness,
      [createCollection('orders')],
      { dirName: '20261127T0000_orders' },
      { prechecks: true, postchecks: false, idempotencyChecks: false },
    );

    expect(failureFields(result.assertNotOk())).toEqual({
      code: 'MIGRATION.PRECHECK_FAILED',
      message: 'Op collection.orders.create stopped: collection orders already exists',
      why: `Postchecks or idempotency checks are turned off, so the runner did not compare the options of collection orders with the options the createCollection call of this migration's migration.ts sets, and no validator, since that call sets none. ${BOTH_WITHOUT_OPTIONS} The next run starts at the first op of this migration. With postchecks or idempotency checks turned off, a run skips no operation, so each operation that already ran runs again. ${NEXT_START('20261127T0000_orders')}`,
      meta: { operationId: 'collection.orders.create', databaseUnchanged: true },
    });
    expect(stepsOf(result)).toEqual([
      DROP_STEP,
      "If orders holds documents you need, give it the options the createCollection call of this migration's migration.ts sets, and no validator, since that call sets none, if it lacks them, and run the command again with postchecks and idempotency checks on, which skip the creation then",
    ]);
  });

  it('names the validator among the options when the create sets one, and that the create is then skipped', async () => {
    const harness = makeHarness({ signed: true });
    harness.inspectionExecutor.collections = [{ name: 'orders' }];

    const result = await executeFromMigrationDirectory(
      harness,
      [createCollection('orders', { validator: { $jsonSchema: { bsonType: 'object' } } })],
      { dirName: '20261127T0000_orders' },
    );

    expect(failureFields(result.assertNotOk()).why).toBe(
      `The database has collection orders without options, and this migration creates it with the options {"validator":{"$jsonSchema":{"bsonType":"object"}}}. ${NEXT_RUN} ${NEXT_START('20261127T0000_orders')}`,
    );
    expect(stepsOf(result)).toEqual([
      DROP_STEP,
      "If orders holds documents you need, give it the options the createCollection call of this migration's migration.ts sets, its validator among them, and run the command again, which then skips the creation",
    ]);
  });

  it("names the extension's operation, not a migration.ts, for an extension's migration", async () => {
    const harness = makeHarness({ signed: true });
    harness.inspectionExecutor.collections = [{ name: 'orders' }];

    const result = await executeFromMigrationDirectory(harness, [createCollection('orders')], {
      dirName: '20261127T0000_orders',
      spaceId: 'audit',
    });

    expect(failureFields(result.assertNotOk())).toEqual({
      code: 'MIGRATION.PRECHECK_FAILED',
      message:
        'Op collection.orders.create stopped: collection orders already exists without the options this migration creates it with',
      why: `${BOTH_WITHOUT_OPTIONS} ${NEXT_RUN} ${NEXT_START('20261127T0000_orders')}`,
      meta: { operationId: 'collection.orders.create', databaseUnchanged: true },
    });
    expect(stepsOf(result)).toEqual([
      DROP_STEP,
      "If orders holds documents you need, give it the options the createCollection operation of this migration sets in the extension's package, and no validator, since that operation sets none, and run the command again, which then skips the creation",
    ]);
  });

  it('says to run again, and never to change the collection, when db init or db update planned the create', async () => {
    const harness = makeHarness({ signed: true });
    harness.inspectionExecutor.collections = [{ name: 'orders' }];

    const checked = await execute(harness, [createCollection('orders')]);
    const unchecked = await execute(harness, [createCollection('orders')], {
      prechecks: true,
      postchecks: false,
      idempotencyChecks: false,
    });

    expect([checked.assertNotOk(), unchecked.assertNotOk()].map(failureFields)).toEqual([
      {
        code: 'MIGRATION.CONCURRENT_CHANGE',
        message: 'Op collection.orders.create stopped: orders already exists in the database',
        why: 'This command planned to create collection orders, because the database had none when it was read. Another program has created it since. Run the command again, which plans from what the database has now; operations that already ran are skipped. The failed apply changed nothing.',
        meta: {
          reason: 'collectionExists',
          operationId: 'collection.orders.create',
          databaseUnchanged: true,
        },
      },
      {
        code: 'MIGRATION.CONCURRENT_CHANGE',
        message: 'Op collection.orders.create stopped: orders already exists in the database',
        why: 'This command planned to create collection orders, because the database had none when it was read. Another program has created it since. Run the command again, which plans from what the database has now. With postchecks or idempotency checks turned off, a run skips no operation, so each operation that already ran runs again. The failed apply changed nothing.',
        meta: {
          reason: 'collectionExists',
          operationId: 'collection.orders.create',
          databaseUnchanged: true,
        },
      },
    ]);
  });

  it('gives a step to run again when another program created the collection, with no word on the signature', async () => {
    const harness = makeHarness({ signed: true });
    harness.inspectionExecutor.collections = [
      { name: 'orders', type: 'collection', options: { capped: true, size: 4096 } },
    ];

    const failure = (await execute(harness, [createCollection('orders')])).assertNotOk();

    expect(failure.nextActions).toEqual([
      {
        kind: 'user-choice',
        label:
          'Run the command again with all the flags you gave it, which plans from what the database has now',
      },
    ]);
    expect(failure.why).not.toMatch(/signature|recorded/);
  });

  it('says to map the model to another collection name when a view has the name', async () => {
    const harness = makeHarness({ signed: true });
    harness.inspectionExecutor.collections = [{ name: 'orders', type: 'view' }];

    const failure = (await execute(harness, [createCollection('orders')])).assertNotOk();

    expect(failure).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      message: 'Op collection.orders.create stopped: orders already exists in the database',
      why: expect.stringMatching(
        /^A view has the name orders, so MongoDB cannot create a collection of that name\. Prisma does not read views, so this command planned the creation\./,
      ),
      nextActions: [
        {
          kind: 'edit-file',
          label: 'Map the model stored in orders to another collection name in the contract source',
        },
        {
          kind: 'user-choice',
          label:
            'After you mapped the model to another collection name, run contract emit, with the --config of this command if it had one',
        },
        {
          kind: 'user-choice',
          label:
            'Once the contract with the other collection name is emitted, run the command again with all the flags you gave it',
        },
      ],
      meta: {
        operationId: 'collection.orders.create',
        failedCheck: { operationId: 'collection.orders.create', phase: 'precheck' },
      },
    });
    expect(failure.meta).not.toHaveProperty('reason');
  });

  it('says the runner cannot tell who made the collection when the create has no after-check, and gives the three ways on', async () => {
    const harness = makeHarness({ signed: true });
    harness.inspectionExecutor.collections = [{ name: 'orders' }];

    const result = await executeFromMigrationDirectory(
      harness,
      [{ ...createCollection('orders'), postcheck: [] }],
      { dirName: '20261127T0000_orders' },
    );

    expect(failureFields(result.assertNotOk())).toEqual({
      code: 'MIGRATION.PRECHECK_FAILED',
      message:
        "Operation collection.orders.create stopped: collection orders already exists, and this migration's create has no after-check that lets a run skip it",
      why: `${FIRST_TWO_WAYS} ${MOVED_ASIDE('20261127T0000_orders')} ${SIGNED_BY_HAND} ${NEXT_STOP} ${NEXT_START('20261127T0000_orders')}`,
      meta: { operationId: 'collection.orders.create', databaseUnchanged: true },
    });
  });

  it('treats a create with no after-check and no migration directory as a defect, since only an ops.json an earlier release wrote has one', async () => {
    const harness = makeHarness({ signed: true });
    harness.inspectionExecutor.collections = [{ name: 'orders' }];

    await expect(
      execute(harness, [{ ...createCollection('orders'), postcheck: [] }]),
    ).rejects.toThrow(InvariantError);
  });

  it('gives the db sign way on a database whose change policy permits reconcile', async () => {
    const result = await executeUnderChange(['migrate', 'reconcile']);

    expect(failureFields(result.assertNotOk()).why).toBe(
      `${FIRST_TWO_WAYS} ${MOVED_ASIDE('20261127T0000_orders')} ${SIGNED_BY_HAND} ${NEXT_STOP} ${NEXT_START('20261127T0000_orders')}`,
    );
  });

  it('gives the move-aside way and leaves out the db sign way on a database whose change policy permits only migrations', async () => {
    const result = await executeUnderChange(['migrate']);

    const { why } = failureFields(result.assertNotOk());
    expect(why).toBe(
      `${FIRST_TWO_WAYS} ${MOVED_ASIDE('20261127T0000_orders')} ${NEXT_STOP} ${NEXT_START('20261127T0000_orders')}`,
    );
    expect(why).not.toMatch(/db sign|permit-policy-change|reconcile|policy/);
  });

  it("leaves out writing ops.json again for an extension's migration, whose operations come from its package, and does not name --to", async () => {
    const result = await executeUnderChange(['migrate'], 'audit');

    expect(failureFields(result.assertNotOk()).why).toBe(
      `${EXTENSION_FIRST_TWO_WAYS} ${EXTENSION_MOVED_ASIDE} ${NEXT_STOP} ${NEXT_START('20261127T0000_orders')}`,
    );
  });

  const unchecked = (name: string) => ({ ...createCollection(name), postcheck: [] });
  async function executeMigrations(
    migrations: readonly (readonly ReturnType<typeof unchecked>[])[],
    existing: readonly string[],
    spaceId?: string,
  ) {
    const policies = { ...DEFAULT_DATABASE_POLICIES, change: ['migrate' as const] };
    const harness = makeHarness({
      prismaCollectionOps: {
        ...rememberingSignatureOps(SIGNED_AT_START),
        readDatabaseConfig: async () => ({ policies }),
      },
    });
    harness.inspectionExecutor.collections = existing.map((name) => ({ name }));
    const plan = { ...makePlan(migrations.flat()), ...ifDefined('spaceId', spaceId) };
    const [edge] = synthEdges(plan);
    if (edge === undefined) throw new Error('synthEdges made no edge');
    return harness.runner.execute({
      plan,
      migrationEdges: migrations.map((operations, index) => ({
        ...edge,
        from: index === 0 ? edge.from : `c${index}`,
        to: index === migrations.length - 1 ? edge.to : `c${index + 1}`,
        dirName: `20261127T000${index}_m${index}`,
        operationCount: operations.length,
      })),
      destinationContract: makeContract('dest'),
      policy: ALL_POLICY,
      frameworkComponents: [],
      policiesInForce: policies,
    });
  }

  it('names no other collection, however many other creates with no after-check the run made or will meet, and says the next run may stop at one the same way', async () => {
    const result = await executeMigrations(
      [
        [unchecked('users'), unchecked('tags')],
        [unchecked('notes'), unchecked('orders'), unchecked('items'), unchecked('logs')],
        [unchecked('archive')],
      ],
      ['orders', 'items', 'archive'],
    );

    const { why } = failureFields(result.assertNotOk());
    expect(why).toContain(
      `Drop orders only if it holds nothing you need, even when an earlier run of this command created it: an operation of that run may have moved documents into it from a collection it then deleted them from, and those documents are only in orders. After you drop it, run the command that stopped again, as you ran it. An operation whose check shows it already ran is skipped; an operation with no check, such as a dropCollection or a copy in a dataTransform, runs again. ${MOVED_ASIDE('20261127T0001_m1')} ${NEXT_STOP} Migration "20261127T0000_m0" is recorded, so the next run starts at migration "20261127T0001_m1".`,
    );
    expect(why).not.toMatch(/users|tags|notes|items|logs|archive/);
  });

  it("names no other collection for an extension's migration either", async () => {
    const result = await executeMigrations(
      [[], [unchecked('orders')], [unchecked('users'), unchecked('items')]],
      ['orders', 'items'],
      'audit',
    );

    expect(failureFields(result.assertNotOk()).why).toBe(
      `${EXTENSION_FIRST_TWO_WAYS} ${EXTENSION_MOVED_ASIDE} ${NEXT_STOP} Migration "20261127T0000_m0" is recorded, so the next run starts at migration "20261127T0001_m1". The operations that ran before the failure stay applied.`,
    );
  });
});
