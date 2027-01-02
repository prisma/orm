import type {
  MongoRunnerDependencies,
  PrismaCollectionOperations,
} from '@internal/family-mongo/control-adapter';
import type {
  MigrationPlan,
  MigrationRunnerExecutionChecks,
} from '@internal/framework-components/control';
import type { AggregateMigrationEdgeRef } from '@internal/migration-tools/aggregate';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import {
  type AnyMongoMigrationOperation,
  CollModCommand,
  MongoExistsExpr,
} from '@internal/mongo-query-ast/control';
import {
  AggregateCommand,
  type AnyMongoCommand,
  DeleteManyCommand,
  DeleteOneCommand,
  FindOneAndDeleteCommand,
  InsertManyCommand,
  InsertOneCommand,
  MongoFieldFilter,
  MongoMatchStage,
  type MongoQueryPlan,
  RawAggregateCommand,
  RawInsertOneCommand,
  RawUpdateOneCommand,
  UpdateManyCommand,
  UpdateOneCommand,
} from '@internal/mongo-query-ast/execution';
import { MongoSchemaCollection, MongoSchemaIR } from '@internal/mongo-schema-ir';
import { ifDefined } from '@internal/utils/defined';
import { isStructuredError } from '@internal/utils/structured-error';
import { ObjectId, UUID } from 'bson';
import { MongoServerError } from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  castField,
  createCollection,
  createIndex,
  dataTransform,
  rawAggregate,
  rawUpdateMany,
  renameCollection,
  renameField,
  setValidation,
  unsetField,
} from '../src/core/migrations/migration-factories';
import { MongoMigrationRunner } from '../src/core/migrations/mongo-runner';
import {
  ALL_POLICY,
  execute,
  executeFromMigrationDirectory,
  failureFields,
  makeCheckPlan,
  makeContract,
  makeHarness,
  makePlan,
  makeRunPlan,
  makeWriteCheckPlan,
  NOOP_SIGNATURE_OPS,
  PLAN_META,
  RUN_COLLECTION,
  StubInspectionExecutor,
  StubMongoAdapter,
  StubMongoDriver,
  serializedOperations,
  synthEdges,
} from './mongo-runner-harness';

describe('MongoMigrationRunner.executeDmlOperation', () => {
  it('runs the DML wire command once when there are no checks to gate it', async () => {
    const harness = makeHarness();
    const op = dataTransform('backfill-status', { run: () => makeRunPlan() });

    const result = await execute(harness, [op]);

    expect(result.assertOk()).toEqual({
      operationsPlanned: 1,
      operationsExecuted: 1,
      changedDatabase: true,
    });
    expect(harness.driver.executeCalls).toEqual([
      { kind: 'updateMany', collection: RUN_COLLECTION },
    ]);
    expect(harness.adapter.loweredPlans).toHaveLength(1);
    expect(harness.adapter.loweredPlans[0]?.command.kind).toBe('rawUpdateMany');
  });

  it('skips run when the postcheck probe reports the transform is already satisfied', async () => {
    const harness = makeHarness();
    const op = dataTransform('backfill-status', {
      check: { source: () => makeCheckPlan() },
      run: () => makeRunPlan(),
    });
    // Postcheck defaults to `expect: 'notExists'` — returning zero rows means
    // the transform is already satisfied, so the runner short-circuits.
    harness.driver.queueResponse([]);

    const result = await execute(harness, [op]);

    expect(result.assertOk()).toEqual({
      operationsPlanned: 1,
      operationsExecuted: 0,
      changedDatabase: true,
    });
    expect(harness.driver.executeCalls).toEqual([
      { kind: 'aggregate', collection: RUN_COLLECTION },
    ]);
  });

  it('fails with PRECHECK_FAILED and does not run the transform when the precheck is violated', async () => {
    const harness = makeHarness();
    const op = dataTransform('backfill-status', {
      check: { source: () => makeCheckPlan() },
      run: () => makeRunPlan(),
    });
    // Precheck expects `exists`; an empty response from the probe means the
    // required precondition is not met.
    harness.driver.queueResponse([]);

    const result = await execute(harness, [op], { idempotencyChecks: false });

    expect(failureFields(result.assertNotOk())).toEqual({
      code: 'MIGRATION.PRECHECK_FAILED',
      message: `Operation ${op.id} failed during precheck`,
      why: 'The failed apply changed nothing.',
      meta: { operationId: op.id, name: op.name, databaseUnchanged: true },
    });
    expect(harness.driver.executeCalls).toEqual([
      { kind: 'aggregate', collection: RUN_COLLECTION },
    ]);
  });

  it('fails with POSTCHECK_FAILED after the run when the postcheck is violated', async () => {
    const harness = makeHarness();
    const op = dataTransform('backfill-status', {
      check: { source: () => makeCheckPlan() },
      run: () => makeRunPlan(),
    });
    // 1) precheck probe (expect: 'exists') — rows present → passes.
    harness.driver.queueResponse([{ _id: 'u1' }]);
    // 2) run — consumes the driver but we don't yield rows.
    harness.driver.queueResponse([]);
    // 3) postcheck probe (expect: 'notExists') — rows present → fails.
    harness.driver.queueResponse([{ _id: 'u1' }]);

    const result = await execute(harness, [op], { idempotencyChecks: false });

    expect(failureFields(result.assertNotOk())).toEqual({
      code: 'MIGRATION.POSTCHECK_FAILED',
      message: `Operation ${op.id} failed during postcheck`,
      why: 'The operations that ran before the failure stay applied.',
      meta: { operationId: op.id, name: op.name, databaseUnchanged: false },
    });
    expect(harness.driver.executeCalls.map((c) => c.kind)).toEqual([
      'aggregate',
      'updateMany',
      'aggregate',
      // The failure counts the documents the check still finds; here the driver answers with none.
      'aggregate',
    ]);
  });

  it.each([
    ['changed no document', { matchedCount: 0, modifiedCount: 0 }, true],
    ['changed a document', { matchedCount: 1, modifiedCount: 1 }, false],
  ])(
    'says whether the database changed when a run that %s fails its postcheck',
    async (_, runResult, databaseUnchanged) => {
      const harness = makeHarness();
      const op = dataTransform('backfill-status', {
        check: { source: () => makeCheckPlan() },
        run: () => makeRunPlan(),
      });
      harness.driver.queueResponse([{ _id: 'u1' }]);
      harness.driver.queueResponse([runResult]);
      harness.driver.queueResponse([{ _id: 'u1' }]);

      const result = await execute(harness, [op], { idempotencyChecks: false });

      expect(failureFields(result.assertNotOk())).toMatchObject({
        code: 'MIGRATION.POSTCHECK_FAILED',
        meta: { databaseUnchanged },
      });
    },
  );

  it('rejects a check whose source is not an aggregate command before invoking driver.execute', async () => {
    const harness = makeHarness();
    const op = dataTransform('backfill-status', {
      check: { source: () => makeWriteCheckPlan() },
      run: () => makeRunPlan(),
    });

    let thrown: unknown;
    try {
      await execute(harness, [op], { idempotencyChecks: false });
    } catch (error) {
      thrown = error;
    }

    expect(isStructuredError(thrown)).toBe(true);
    expect(thrown).toMatchObject({
      code: 'MIGRATION.DATA_TRANSFORM_CHECK_NOT_READ_ONLY',
      meta: {
        commandKind: 'rawUpdateMany',
        collection: RUN_COLLECTION,
      },
    });
    expect((thrown as Error).message).toContain('rawUpdateMany');
    expect(harness.driver.executeCalls).toEqual([]);
  });

  it.each(['$out', '$merge'])(
    'rejects a check whose aggregate writes with %s before invoking driver.execute',
    async (stage) => {
      const harness = makeHarness();
      const op = dataTransform('backfill-status', {
        check: {
          source: () => ({
            collection: RUN_COLLECTION,
            command: new RawAggregateCommand(RUN_COLLECTION, [{ $match: {} }, { [stage]: 'copy' }]),
            meta: PLAN_META,
          }),
        },
        run: () => makeRunPlan(),
      });

      await expect(execute(harness, [op], { idempotencyChecks: false })).rejects.toMatchObject({
        code: 'MIGRATION.DATA_TRANSFORM_CHECK_NOT_READ_ONLY',
        message: `Migration check rejected: stage "${stage}" is not read-only`,
        meta: { stage, collection: RUN_COLLECTION },
      });
      expect(harness.driver.executeCalls).toEqual([]);
    },
  );

  it('dispatches DDL ops through executeDdl seam and data ops through adapter.lower + driver.execute, in plan order', async () => {
    const harness = makeHarness();
    const ddlOp = createCollection('orders');
    const dataOp = dataTransform('seed-orders', { run: () => makeRunPlan() });

    const result = await execute(harness, [ddlOp, dataOp], {
      prechecks: false,
      postchecks: false,
      idempotencyChecks: false,
    });

    expect(result.assertOk()).toEqual({
      operationsPlanned: 2,
      operationsExecuted: 2,
      changedDatabase: true,
    });
    expect(harness.ddlCalls).toEqual(['ddl:createCollection:orders']);
    expect(harness.driver.executeCalls).toHaveLength(1);
    expect(harness.driver.executeCalls[0]).toMatchObject({
      kind: 'updateMany',
      collection: RUN_COLLECTION,
    });
    expect(harness.log.entries).toEqual([
      'ddl:createCollection:orders',
      `dml:updateMany:${RUN_COLLECTION}`,
    ]);
  });
});

describe('MongoMigrationRunner schema verification', () => {
  interface ContractSignatureCallLog {
    readonly initSignature: number;
    readonly updateSignature: number;
    readonly writeLedgerEntry: number;
  }

  function makeTrackingSignatureOps(): {
    ops: PrismaCollectionOperations;
    calls: ContractSignatureCallLog;
  } {
    const calls = { initSignature: 0, updateSignature: 0, writeLedgerEntry: 0 };
    const ops: PrismaCollectionOperations = {
      signatureLocation: 'prisma_signatures',
      databaseConfigLocation: 'the collection prisma_config',
      missingPrismaCollections: async () => [],
      readSignature: async () => null,
      readDatabaseConfig: async () => ({ policies: undefined }),
      initSignature: async () => {
        calls.initSignature++;
        return true;
      },
      updateSignature: async () => {
        calls.updateSignature++;
        return true;
      },
      deleteSignature: async () => false,
      recordDatabasePolicies: async () => true,
      writeLedgerEntries: async (_space, _startedFrom, entries) => {
        calls.writeLedgerEntry += entries.length;
      },
    };
    return { ops, calls };
  }

  function makeHarnessWithDrift(): {
    runner: MongoMigrationRunner;
    calls: ContractSignatureCallLog;
  } {
    const { ops, calls } = makeTrackingSignatureOps();
    const driver = new StubMongoDriver();
    const adapter = new StubMongoAdapter();
    const inspectionExecutor = new StubInspectionExecutor();
    const driftIR = new MongoSchemaIR([new MongoSchemaCollection({ name: 'rogue' })], {
      fromDatabase: false,
    });
    const deps: MongoRunnerDependencies = {
      inspectionExecutor,
      adapter,
      driver,
      executeDdl: async () => {},
      prismaCollectionOps: ops,
      introspectSchema: async () => driftIR,
    };
    return { runner: new MongoMigrationRunner(deps), calls };
  }

  it('returns SCHEMA_VERIFY_FAILED with issues when live schema diverges from contract', async () => {
    const { runner, calls } = makeHarnessWithDrift();
    const ddlOp = createCollection('orders');

    const driftPlan = makePlan([ddlOp]);
    const result = await runner.execute({
      plan: driftPlan,
      migrationEdges: synthEdges(driftPlan),
      destinationContract: makeContract('dest'),
      policy: ALL_POLICY,
      frameworkComponents: [],
      executionChecks: { prechecks: false, postchecks: false, idempotencyChecks: false },
    });

    const failure = result.assertNotOk();
    expect(failure.code).toBe('MIGRATION.SCHEMA_VERIFY_FAILED');
    expect(failure.why).toBe(
      'The schema check after apply found: extra: rogue. The operations that ran before the failure stay applied.',
    );
    expect(failure.meta).toEqual({
      databaseUnchanged: false,
      schemaIssues: expect.arrayContaining([expect.objectContaining({ path: ['rogue'] })]),
    });
    expect(calls).toEqual({ initSignature: 0, updateSignature: 0, writeLedgerEntry: 0 });
  });

  it('skips verification when the no-op short-circuit fires (no operations + signature matches destination)', async () => {
    const { ops, calls } = makeTrackingSignatureOps();
    const trackingReadSignature: PrismaCollectionOperations = {
      ...ops,
      readSignature: async () => ({
        storageHash: 'dest',
        profileHash: 'dest',
        updatedAt: new Date(),
        invariants: [],
      }),
    };
    let introspectCalls = 0;
    const driver = new StubMongoDriver();
    const adapter = new StubMongoAdapter();
    const inspectionExecutor = new StubInspectionExecutor();
    const driftIR = new MongoSchemaIR([new MongoSchemaCollection({ name: 'rogue' })], {
      fromDatabase: false,
    });
    const deps: MongoRunnerDependencies = {
      inspectionExecutor,
      adapter,
      driver,
      executeDdl: async () => {},
      prismaCollectionOps: trackingReadSignature,
      introspectSchema: async () => {
        introspectCalls++;
        return driftIR;
      },
    };

    const runner = new MongoMigrationRunner(deps);
    const noOpPlan: MigrationPlan = {
      targetId: 'mongo',
      origin: { storageHash: 'dest' },
      destination: { storageHash: 'dest' },
      operations: [] as unknown as MigrationPlan['operations'],
    };
    const result = await runner.execute({
      plan: noOpPlan,
      migrationEdges: synthEdges(noOpPlan),
      destinationContract: makeContract('dest'),
      policy: ALL_POLICY,
      frameworkComponents: [],
    });

    expect(result.assertOk()).toEqual({
      operationsPlanned: 0,
      operationsExecuted: 0,
      changedDatabase: false,
    });
    expect(introspectCalls).toBe(0);
    expect(calls).toEqual({ initSignature: 0, updateSignature: 0, writeLedgerEntry: 0 });
  });

  it('treats out-of-band collections as warnings under strictVerification: false', async () => {
    const { runner, calls } = makeHarnessWithDrift();
    const ddlOp = createCollection('orders');

    const warnPlan = makePlan([ddlOp]);
    const result = await runner.execute({
      plan: warnPlan,
      migrationEdges: synthEdges(warnPlan),
      destinationContract: makeContract('dest'),
      policy: ALL_POLICY,
      frameworkComponents: [],
      strictVerification: false,
      executionChecks: { prechecks: false, postchecks: false, idempotencyChecks: false },
    });

    expect(result.assertOk()).toEqual({
      operationsPlanned: 1,
      operationsExecuted: 1,
      changedDatabase: true,
    });
    expect(calls.initSignature).toBe(1);
    expect(calls.writeLedgerEntry).toBe(1);
  });
});

const LEDGER_TEST_SPACE_ID = 'ledger-test';

type LedgerEntryPayload = Parameters<PrismaCollectionOperations['writeLedgerEntries']>[2][number];

function makeLedgerHarness(): {
  runner: MongoMigrationRunner;
  ledgerEntries: LedgerEntryPayload[];
} {
  const ledgerEntries: LedgerEntryPayload[] = [];
  const prismaCollectionOps: PrismaCollectionOperations = {
    signatureLocation: 'prisma_signatures',
    databaseConfigLocation: 'the collection prisma_config',
    missingPrismaCollections: async () => [],
    readSignature: async () => null,
    readDatabaseConfig: async () => ({ policies: undefined }),
    initSignature: async () => true,
    updateSignature: async () => true,
    deleteSignature: async () => false,
    recordDatabasePolicies: async () => true,
    writeLedgerEntries: async (_space, _startedFrom, entries) => {
      ledgerEntries.push(...entries);
    },
  };
  const deps: MongoRunnerDependencies = {
    inspectionExecutor: new StubInspectionExecutor(),
    adapter: new StubMongoAdapter(),
    driver: new StubMongoDriver(),
    executeDdl: async () => {},
    prismaCollectionOps,
    introspectSchema: async () => new MongoSchemaIR([], { fromDatabase: false }),
  };
  return { runner: new MongoMigrationRunner(deps), ledgerEntries };
}

function makeLedgerPlan(
  ops: readonly AnyMongoMigrationOperation[],
  options: {
    readonly destinationHash?: string;
    readonly migrationEdges?: readonly AggregateMigrationEdgeRef[];
  } = {},
): MigrationPlan {
  return {
    targetId: 'mongo',
    spaceId: LEDGER_TEST_SPACE_ID,
    origin: null,
    destination: { storageHash: options.destinationHash ?? 'dest' },
    operations: serializedOperations(ops) as unknown as MigrationPlan['operations'],
  };
}

const LEDGER_EXECUTION_CHECKS: MigrationRunnerExecutionChecks = {
  prechecks: false,
  postchecks: false,
  idempotencyChecks: false,
};

describe('MongoMigrationRunner - per-edge ledger', () => {
  it('writes one ledger entry for a single-edge apply with space, name, hash, from/to, and that edge ops', async () => {
    const { runner, ledgerEntries } = makeLedgerHarness();
    const destHash = 'dest';
    const edges: readonly AggregateMigrationEdgeRef[] = [
      {
        migrationHash: 'mig-single',
        dirName: '001_single',
        from: EMPTY_CONTRACT_HASH,
        to: destHash,
        operationCount: 1,
      },
    ];
    const planOps = serializedOperations([createCollection('ledger_single')]);
    const result = await runner.execute({
      plan: makeLedgerPlan([createCollection('ledger_single')], { destinationHash: destHash }),
      destinationContract: makeContract(destHash),
      policy: ALL_POLICY,
      frameworkComponents: [],
      strictVerification: false,
      executionChecks: LEDGER_EXECUTION_CHECKS,
      migrationEdges: edges,
    });

    expect(result.assertOk()).toEqual({
      operationsPlanned: 1,
      operationsExecuted: 1,
      changedDatabase: true,
    });
    expect(ledgerEntries).toHaveLength(1);
    expect(ledgerEntries[0]).toMatchObject({
      from: EMPTY_CONTRACT_HASH,
      to: destHash,
      migrationName: '001_single',
      migrationHash: 'mig-single',
    });
    const storedOps = ledgerEntries[0]?.operations as Array<{ id: string }>;
    expect(storedOps).toHaveLength(1);
    expect(storedOps[0]?.id).toBe((planOps[0] as { id: string }).id);
  });

  it('writes N ledger entries in walk order for multi-edge apply with ops attributed per edge', async () => {
    const { runner, ledgerEntries } = makeLedgerHarness();
    const hashA = 'ledger-mid-a';
    const hashB = 'ledger-mid-b';
    const destHash = 'dest';
    const edges: readonly AggregateMigrationEdgeRef[] = [
      {
        migrationHash: 'mig-a',
        dirName: '001_a',
        from: EMPTY_CONTRACT_HASH,
        to: hashA,
        operationCount: 1,
      },
      {
        migrationHash: 'mig-b',
        dirName: '002_b',
        from: hashA,
        to: hashB,
        operationCount: 2,
      },
      {
        migrationHash: 'mig-c',
        dirName: '003_c',
        from: hashB,
        to: destHash,
        operationCount: 1,
      },
    ];
    const ops = [
      createCollection('ledger_a'),
      createCollection('ledger_b1'),
      createCollection('ledger_b2'),
      createCollection('ledger_c'),
    ];
    const planOps = serializedOperations(ops) as Array<{ id: string }>;

    const result = await runner.execute({
      plan: makeLedgerPlan(ops, { destinationHash: destHash }),
      destinationContract: makeContract(destHash),
      policy: ALL_POLICY,
      frameworkComponents: [],
      strictVerification: false,
      executionChecks: LEDGER_EXECUTION_CHECKS,
      migrationEdges: edges,
    });

    expect(result.assertOk()).toEqual({
      operationsPlanned: 4,
      operationsExecuted: 4,
      changedDatabase: true,
    });
    expect(ledgerEntries).toHaveLength(3);
    expect(ledgerEntries.map((e) => e.migrationName)).toEqual(['001_a', '002_b', '003_c']);
    expect(ledgerEntries[0]).toMatchObject({
      from: EMPTY_CONTRACT_HASH,
      to: hashA,
      migrationHash: 'mig-a',
    });
    expect(ledgerEntries[1]).toMatchObject({
      from: hashA,
      to: hashB,
      migrationHash: 'mig-b',
    });
    expect(ledgerEntries[2]).toMatchObject({
      from: hashB,
      to: destHash,
      migrationHash: 'mig-c',
    });

    const opCounts = ledgerEntries.map((e) => (e.operations as unknown[]).length);
    expect(opCounts).toEqual([1, 2, 1]);
    const opIds = ledgerEntries.flatMap((e) =>
      (e.operations as Array<{ id: string }>).map((o) => o.id),
    );
    expect(opIds).toEqual(planOps.map((o) => o.id));
  });

  it('throws when migrationEdges operationCount sum does not match plan.operations length', async () => {
    const { runner } = makeLedgerHarness();
    const destHash = 'dest';
    const edges: readonly AggregateMigrationEdgeRef[] = [
      {
        migrationHash: 'mig-single',
        dirName: '001_single',
        from: EMPTY_CONTRACT_HASH,
        to: destHash,
        operationCount: 2,
      },
    ];

    await expect(
      runner.execute({
        plan: makeLedgerPlan([createCollection('ledger_single')], { destinationHash: destHash }),
        destinationContract: makeContract(destHash),
        policy: ALL_POLICY,
        frameworkComponents: [],
        strictVerification: false,
        executionChecks: LEDGER_EXECUTION_CHECKS,
        migrationEdges: edges,
      }),
    ).rejects.toThrow(/does not match sum of migrationEdges operationCount/);
  });

  it('writes one synthesised ledger entry with empty migration name for synth apply with a single synth edge', async () => {
    const { runner, ledgerEntries } = makeLedgerHarness();
    const destHash = 'dest';
    const plan = makeLedgerPlan([createCollection('ledger_synth')], { destinationHash: destHash });
    const synthEdges: readonly AggregateMigrationEdgeRef[] = [
      {
        dirName: '',
        migrationHash: destHash,
        from: '',
        to: destHash,
        operationCount: plan.operations.length,
      },
    ];

    const result = await runner.execute({
      plan,
      destinationContract: makeContract(destHash),
      policy: ALL_POLICY,
      frameworkComponents: [],
      strictVerification: false,
      executionChecks: LEDGER_EXECUTION_CHECKS,
      migrationEdges: synthEdges,
    });

    expect(result.assertOk()).toEqual({
      operationsPlanned: 1,
      operationsExecuted: 1,
      changedDatabase: true,
    });
    expect(ledgerEntries).toHaveLength(1);
    expect(ledgerEntries[0]).toMatchObject({
      from: '',
      to: destHash,
      migrationName: '',
      migrationHash: destHash,
    });
    expect((ledgerEntries[0]!.operations as unknown[]).length).toBe(1);
  });
});

const COMMAND_ECHO =
  'not authorized on app to execute command { update: "users", ordered: true, bypassDocumentValidation: true, lsid: { id: UUID("0b2c8a4e-6f0d-4a7e-9d6f-2f1d5c3e8a91") }, txnNumber: 1, $clusterTime: { clusterTime: Timestamp(1791552000, 3), signature: { hash: BinData(0, 7F3C1D9E2A4B6C8D0E1F2A3B4C5D6E7F8A9B0C1D), keyId: 7421987654321098753 } }, $db: "app" }';

describe('MongoMigrationRunner, a document rewrite without the privilege to skip validation', () => {
  const unauthorized = () =>
    new MongoServerError({
      ok: 0,
      code: 13,
      codeName: 'Unauthorized',
      errmsg: COMMAND_ECHO,
    });

  it('names the bypassDocumentValidation action and the roles that grant it', async () => {
    const harness = makeHarness();
    harness.driver.queueResponse([{ _id: 1 }]);
    harness.driver.failUpdateManyWith(unauthorized());

    const result = await execute(harness, [unsetField('users', 'nickname')]);

    expect(JSON.stringify(result.assertNotOk())).not.toContain('clusterTime');
    expect(failureFields(result.assertNotOk())).toEqual({
      code: 'MIGRATION.EXECUTION_FAILED',
      message:
        'Operation field.users.nickname.unset failed: the database user may not skip document validation',
      why: 'Rewriting or copying documents to fit the new schema skips document validation, because the old validator rejects the new shape. MongoDB refused it with error 13 (Unauthorized). Grant the user the bypassDocumentValidation action on the database, for example with the dbAdmin or restore role. Then run the command again; operations that already ran are skipped. The failed apply changed nothing.',
      meta: {
        operationId: 'field.users.nickname.unset',
        mongoCode: 13,
        codeName: 'Unauthorized',
        databaseUnchanged: true,
      },
    });
  });

  it('fails a rewrite that MongoDB stops partway on a duplicate key, naming the index to resolve', async () => {
    const harness = makeHarness();
    harness.driver.queueResponse([{ _id: 1 }]);
    harness.driver.failUpdateManyWith(
      new MongoServerError({
        ok: 0,
        code: 11000,
        codeName: 'DuplicateKey',
        errmsg:
          'Plan executor error during update :: caused by :: E11000 duplicate key error collection: app.users index: code_1 dup key: { code: 1 }',
      }),
    );

    const result = await execute(harness, [
      castField({ collection: 'users', field: 'code', from: ['string'], to: 'int' }),
    ]);

    expect(failureFields(result.assertNotOk())).toEqual({
      code: 'MIGRATION.EXECUTION_FAILED',
      message:
        'Operation field.users.code.cast(int) failed: MongoDB error 11000 (DuplicateKey): E11000 duplicate key error collection: app.users index: code_1 dup key: { code: 1 }',
      why: 'Documents the rewrite changed before the error stay changed. The rewrite would give two documents the same value under unique index "code_1". Change or remove the documents that would collide, then run the command again; operations that already ran are skipped. The operations that ran before the failure stay applied.',
      meta: {
        operationId: 'field.users.code.cast(int)',
        mongoCode: 11000,
        codeName: 'DuplicateKey',
        databaseUnchanged: false,
      },
    });
  });

  it('fails a rewrite that MongoDB stops partway for another reason, without claiming a re-run finishes it', async () => {
    const harness = makeHarness();
    harness.driver.queueResponse([{ _id: 1 }]);
    harness.driver.failUpdateManyWith(
      new MongoServerError({
        ok: 0,
        code: 50,
        codeName: 'MaxTimeMSExpired',
        errmsg: 'operation exceeded time limit',
      }),
    );

    const result = await execute(harness, [
      castField({ collection: 'users', field: 'code', from: ['string'], to: 'int' }),
    ]);

    expect(failureFields(result.assertNotOk())).toEqual({
      code: 'MIGRATION.EXECUTION_FAILED',
      message:
        'Operation field.users.code.cast(int) failed: MongoDB error 50 (MaxTimeMSExpired): operation exceeded time limit',
      why: 'Documents the rewrite changed before the error stay changed. The operations that ran before the failure stay applied.',
      meta: {
        operationId: 'field.users.code.cast(int)',
        mongoCode: 50,
        codeName: 'MaxTimeMSExpired',
        databaseUnchanged: false,
      },
    });
  });

  it('gives a data transform whose run skips validation the same advice', async () => {
    const harness = makeHarness();
    harness.driver.failUpdateManyWith(unauthorized());

    const result = await execute(harness, [
      dataTransform('User.age', {
        run: () =>
          rawUpdateMany('users', { age: null }, [{ $set: { age: 0 } }], {
            bypassDocumentValidation: true,
          }),
      }),
    ]);

    expect(result.assertNotOk().message).toBe(
      'Operation data_transform.User.age failed: the database user may not skip document validation',
    );
  });

  it('gives a data transform whose copy skips validation the same advice', async () => {
    const harness = makeHarness();
    harness.driver.failAggregateWith(unauthorized());

    const result = await execute(harness, [
      dataTransform('move User to members', {
        run: () =>
          rawAggregate('users', [{ $match: { kind: 'user' } }, { $merge: { into: 'members' } }], {
            bypassDocumentValidation: true,
          }),
      }),
    ]);

    expect(failureFields(result.assertNotOk())).toMatchObject({
      message:
        'Operation data_transform.move User to members failed: the database user may not skip document validation',
      why: 'Rewriting or copying documents to fit the new schema skips document validation, because the old validator rejects the new shape. MongoDB refused it with error 13 (Unauthorized). Grant the user the bypassDocumentValidation action on the database, for example with the dbAdmin or restore role. Then run the command again; operations that already ran are skipped. The failed apply changed nothing.',
    });
  });

  it("names any other failure of a data transform's update, with the user's update as the place to fix it", async () => {
    const harness = makeHarness();
    harness.driver.failUpdateManyWith(unauthorized());

    const result = await executeFromMigrationDirectory(
      harness,
      [dataTransform('backfill-status', { run: () => makeRunPlan() })],
      { dirName: '20261201T0000_backfill' },
    );

    expect(failureFields(result.assertNotOk())).toMatchObject({
      code: 'MIGRATION.EXECUTION_FAILED',
      why: "Documents the update changed before the error stay changed. Until a re-run finishes, a document the update already changed may no longer fit the collection's current validator, so updates to it fail. When the command runs again, this update runs again over every document its filter selects then. If that filter still selects documents it already changed, make the update give the same result when it runs twice, or restore those documents before you run the command again. Fix what MongoDB names; when it comes from the update, change it in the migration's migration.ts; then run that migration.ts with node. Then run the command again. An operation whose check shows it already ran is skipped; an operation with no check, such as a copy in a dataTransform, runs again. The operations that ran before the failure stay applied.",
      meta: {
        operationId: 'data_transform.backfill-status',
        mongoCode: 13,
        codeName: 'Unauthorized',
      },
    });
  });
});

describe('MongoMigrationRunner, a field rename stopped because documents already hold the new name', () => {
  it('says which collection, how to find the documents, and that nothing changed when no operation ran before it', async () => {
    const harness = makeHarness();
    harness.driver.queueResponse([{ _id: 1 }]);
    harness.driver.queueResponse([{ _id: 2 }]);

    const result = await execute(harness, [
      renameField('posts', 'title', 'headline', { filter: { type: 'bug' } }),
    ]);

    expect(failureFields(result.assertNotOk())).toEqual({
      code: 'MIGRATION.PRECHECK_FAILED',
      message:
        'Operation field.posts.title.rename(headline).where({"type":"bug"}) stopped: some documents in collection posts already hold headline as well as title',
      why: 'Renaming title to headline would overwrite their headline. Find them with db.getCollection("posts").find({"$and":[{"type":"bug"},{"title":{"$exists":true}},{"headline":{"$exists":true}}]}) in mongosh, and move or remove one of the two values in each. Once the documents are fixed, run the command again; operations that already ran are skipped. The failed apply changed nothing.',
      meta: {
        databaseUnchanged: true,
        operationId: 'field.posts.title.rename(headline).where({"type":"bug"})',
        name: 'field.posts.title.rename(headline).where({"type":"bug"})',
      },
    });
  });
});

describe('MongoMigrationRunner, a collection rename stopped because the new collection exists', () => {
  it('says that the new collection exists, names both collections, and once that the failed apply changed nothing', async () => {
    const harness = makeHarness();
    harness.inspectionExecutor.collections = [{ name: 'events' }, { name: 'occasions' }];

    const result = await executeFromMigrationDirectory(
      harness,
      [renameCollection('events', 'occasions')],
      { dirName: '20261201T0000_occasions' },
    );

    expect(harness.ddlCalls).toEqual([]);
    expect(failureFields(result.assertNotOk())).toEqual({
      code: 'MIGRATION.PRECHECK_FAILED',
      message:
        'Operation collection.events.rename(occasions) stopped: collection occasions already exists, so collection events cannot be renamed to it',
      why: 'If occasions holds nothing you need, drop it, then run the command again; operations that already ran are skipped. If an earlier operation of the same migration created occasions, as a createIndex on occasions does, change its migration.ts: put renameCollection("events", "occasions") right after the drops of indexes on "events", if there are any, and before every other operation. Then run node on that migration.ts; then drop occasions; then run the command again. If occasions is a temporary name that a refused rename suggested, you can instead delete this migration; then give the model that uses collection occasions another temporary name in the contract source, one the database does not have; then run `prisma contract emit`; then plan again. The failed apply changed nothing.',
      meta: { operationId: 'collection.events.rename(occasions)', databaseUnchanged: true },
    });
  });

  it("names no migration.ts for an extension's migration, whose operations come from its package", async () => {
    const harness = makeHarness();
    harness.inspectionExecutor.collections = [{ name: 'events' }, { name: 'occasions' }];

    const result = await executeFromMigrationDirectory(
      harness,
      [renameCollection('events', 'occasions')],
      { dirName: '20261201T0000_occasions', spaceId: 'audit' },
    );

    expect(result.assertNotOk().why).toBe(
      'If occasions holds nothing you need, drop it, then run the command again; operations that already ran are skipped. This migration belongs to an extension, so only a new version of the extension can change its operations. The failed apply changed nothing.',
    );
  });

  it('names no migration.ts when db update made the rename, which writes none', async () => {
    const harness = makeHarness();
    harness.inspectionExecutor.collections = [{ name: 'events' }, { name: 'occasions' }];

    const result = await execute(harness, [renameCollection('events', 'occasions')]);

    expect(result.assertNotOk().why).toBe(
      'If occasions holds nothing you need, drop it, then run the command again; operations that already ran are skipped. If occasions is a temporary name that a refused rename suggested, you can instead give the model that uses collection occasions another temporary name in the contract source, one the database does not have; then run `prisma contract emit`; then run the command again. The failed apply changed nothing.',
    );
  });
});

describe('MongoMigrationRunner, a DDL precheck that does not hold', () => {
  it('reports the failed check once, in meta.failedCheck', async () => {
    const harness = makeHarness();
    harness.inspectionExecutor.indexes = [{ name: 'email_1', key: { name: 1 } }];

    const result = await execute(
      harness,
      [createIndex('orders', [{ field: 'email', direction: 1 }], { name: 'email_1' })],
      { prechecks: true, postchecks: false, idempotencyChecks: false },
    );

    expect(failureFields(result.assertNotOk())).toEqual({
      code: 'MIGRATION.PRECHECK_FAILED',
      message:
        'Operation index.orders.create(email_1) failed during precheck: no index named email_1 exists on orders',
      why: 'Before operation index.orders.create(email_1) runs, it checks: no index named email_1 exists on orders. That check failed: the database already has an index named "email_1" in "orders". The failed apply changed nothing.',
      meta: {
        databaseUnchanged: true,
        failedCheck: {
          operationId: 'index.orders.create(email_1)',
          phase: 'precheck',
          description: 'no index named email_1 exists on orders',
          expectation: { expects: 'absent', object: 'an index named "email_1" in "orders"' },
        },
      },
    });
  });
});

describe('MongoMigrationRunner, a DDL precheck that reads documents', () => {
  function validatorWithDocumentCheck(): AnyMongoMigrationOperation {
    return {
      id: 'validator.users.update',
      label: 'Update validator on users',
      operationClass: 'widening',
      precheck: [
        {
          description: 'no document in users matches',
          source: makeCheckPlan(),
          filter: MongoExistsExpr.exists('_id'),
          expect: 'notExists',
        },
      ],
      execute: [
        {
          description: 'update validator on users',
          command: new CollModCommand(RUN_COLLECTION, { validator: { $jsonSchema: {} } }),
        },
      ],
      postcheck: [],
    };
  }

  it('reads the documents through the adapter and the driver, and runs the operation when none match', async () => {
    const harness = makeHarness();

    const result = await execute(harness, [validatorWithDocumentCheck()]);

    expect(result.ok).toBe(true);
    expect(harness.log.entries).toEqual([
      `dml:aggregate:${RUN_COLLECTION}`,
      `ddl:collMod:${RUN_COLLECTION}`,
    ]);
    expect(harness.inspectionExecutor.calls).toEqual([]);
  });

  it('fails the precheck when a document matches, and runs nothing', async () => {
    const harness = makeHarness();
    harness.driver.queueResponse([{ _id: 'u1' }]);

    const result = await execute(harness, [validatorWithDocumentCheck()]);

    expect(result.assertNotOk().code).toBe('MIGRATION.PRECHECK_FAILED');
    expect(harness.ddlCalls).toEqual([]);
  });

  it('rejects a document check that writes, in words for any migration check', async () => {
    const harness = makeHarness();
    const op = validatorWithDocumentCheck();

    await expect(
      execute(harness, [
        { ...op, precheck: [{ ...op.precheck[0]!, source: makeWriteCheckPlan() }] },
      ] as AnyMongoMigrationOperation[]),
    ).rejects.toMatchObject({
      code: 'MIGRATION.DATA_TRANSFORM_CHECK_NOT_READ_ONLY',
      message: 'Migration check rejected: command kind "rawUpdateMany" is not read-only',
      why: 'A migration check must read with an aggregate or rawAggregate command, so that running it cannot change the database.',
    });
  });

  it('gives the plain precheck failure when the documents were fixed before they were counted', async () => {
    const harness = makeHarness();
    harness.driver.queueResponse([{ _id: 'u1' }]);
    harness.driver.queueResponse([]);

    const result = await execute(harness, [validatorWithDocumentCheck()]);

    expect(result.assertNotOk().message).toBe(
      'Operation validator.users.update failed during precheck: no document in users matches',
    );
  });

  it.each([
    [new Date('2024-05-01T10:00:00.000Z'), 'ISODate("2024-05-01T10:00:00.000Z")'],
    [
      new UUID('3f2a8c1e-4b5d-4e6f-8a9b-0c1d2e3f4a5b'),
      'UUID("3f2a8c1e-4b5d-4e6f-8a9b-0c1d2e3f4a5b")',
    ],
    [new ObjectId('64b7f0c2a1b2c3d4e5f60718'), 'ObjectId("64b7f0c2a1b2c3d4e5f60718")'],
    ['ada', '"ada"'],
    [42, '42'],
  ])('writes the _id %s as mongosh does', async (documentId, written) => {
    const harness = makeHarness();
    harness.driver.queueResponse([{ _id: documentId }]);
    harness.driver.queueResponse([{ _id: null, documents: 1, documentId }]);

    const result = await execute(harness, [validatorWithDocumentCheck()]);

    expect(result.assertNotOk().meta['documentsFailingValidator']).toMatchObject({
      documentId: written,
    });
  });
});

describe('MongoMigrationRunner, a DDL postcheck that does not hold', () => {
  it('reports the failed check in meta.failedCheck, with what it expected', async () => {
    const harness = makeHarness();
    harness.inspectionExecutor.collections = [{ name: 'events' }];

    const result = await execute(harness, [renameCollection('events', 'occasions')], {
      prechecks: true,
      postchecks: true,
      idempotencyChecks: false,
    });

    expect(failureFields(result.assertNotOk())).toEqual({
      code: 'MIGRATION.POSTCHECK_FAILED',
      message:
        'Operation collection.events.rename(occasions) failed during postcheck: collection occasions exists',
      why: 'After operation collection.events.rename(occasions) ran, it checks: collection occasions exists. That check failed: the database has no collection "occasions". The operations that ran before the failure stay applied.',
      meta: {
        databaseUnchanged: false,
        operationId: 'collection.events.rename(occasions)',
        failedCheck: {
          operationId: 'collection.events.rename(occasions)',
          phase: 'postcheck',
          description: 'collection occasions exists',
          expectation: { expects: 'present', object: 'collection "occasions"' },
        },
      },
    });
  });
});

describe('MongoMigrationRunner, a failure after an earlier space changed the database', () => {
  it('says the operations that ran stay applied, though this space changed nothing', async () => {
    const harness = makeHarness();
    harness.inspectionExecutor.indexes = [{ name: 'email_1', key: { name: 1 } }];
    const plan = makePlan([
      createIndex('orders', [{ field: 'email', direction: 1 }], { name: 'email_1' }),
    ]);

    const result = await harness.runner.execute({
      plan,
      migrationEdges: synthEdges(plan),
      destinationContract: makeContract('dest'),
      policy: ALL_POLICY,
      frameworkComponents: [],
      executionChecks: { prechecks: true, postchecks: false, idempotencyChecks: false },
      databaseChangedBefore: true,
    });

    const failure = result.assertNotOk();
    expect({
      databaseUnchanged: failure.meta.databaseUnchanged,
      why: failure.why,
    }).toEqual({
      databaseUnchanged: false,
      why: 'Before operation index.orders.create(email_1) runs, it checks: no index named email_1 exists on orders. That check failed: the database already has an index named "email_1" in "orders". The operations that ran before the failure stay applied.',
    });
  });
});

describe('MongoMigrationRunner, an index check that finds an index of the same keys', () => {
  it('names the keys it matched when another index holds the same keys and options', async () => {
    const harness = makeHarness();
    harness.inspectionExecutor.indexes = [{ name: 'by_email', key: { email: 1 } }];

    const result = await execute(
      harness,
      [createIndex('users', [{ field: 'email', direction: 1 }])],
      {
        prechecks: true,
        postchecks: false,
        idempotencyChecks: false,
      },
    );

    expect(result.assertNotOk().why).toBe(
      'Before operation index.users.create(email_1) runs, it checks: no index with the same keys and options exists on users. That check failed: the database already has an index on { email: 1 } in "users". The failed apply changed nothing.',
    );
  });

  it('names the index name it matched when another index holds the name', async () => {
    const harness = makeHarness();
    harness.inspectionExecutor.indexes = [{ name: 'email_1', key: { name: 1 } }];

    const result = await execute(
      harness,
      [createIndex('users', [{ field: 'email', direction: 1 }], { name: 'email_1' })],
      {
        prechecks: true,
        postchecks: false,
        idempotencyChecks: false,
      },
    );

    expect(result.assertNotOk().why).toBe(
      'Before operation index.users.create(email_1) runs, it checks: no index named email_1 exists on users. That check failed: the database already has an index named "email_1" in "users". The failed apply changed nothing.',
    );
  });
});

describe('MongoMigrationRunner, a DDL command that fails for a reason other than a unique index build', () => {
  it('surfaces its own error without reading the collection', async () => {
    const ddlError = new Error('collection create refused');
    const inspectionExecutor = new StubInspectionExecutor();
    inspectionExecutor.listCollections = async () => {
      throw new Error('listCollections failed');
    };
    const runner = new MongoMigrationRunner({
      inspectionExecutor,
      adapter: new StubMongoAdapter(),
      driver: new StubMongoDriver(),
      executeDdl: async () => {
        throw ddlError;
      },
      prismaCollectionOps: NOOP_SIGNATURE_OPS,
      introspectSchema: async () => new MongoSchemaIR([], { fromDatabase: false }),
    });
    const plan = makePlan([createCollection('orders')]);

    await expect(
      runner.execute({
        plan,
        migrationEdges: synthEdges(plan),
        destinationContract: makeContract('dest'),
        policy: ALL_POLICY,
        frameworkComponents: [],
        executionChecks: { prechecks: false, postchecks: false, idempotencyChecks: false },
      }),
    ).rejects.toBe(ddlError);
  });
});

describe('MongoMigrationRunner, a write of a data transform that MongoDB refuses', () => {
  const query = (command: AnyMongoCommand): MongoQueryPlan => ({
    collection: 'depots',
    command,
    meta: { target: 'mongo', storageHash: 'test', lane: 'mongo-query' },
  });
  const berlin = MongoFieldFilter.eq('_id', 'berlin');
  const insert = new InsertManyCommand('depots', [{ _id: 'berlin' }, { _id: 'bonn' }]);
  const error = Object.assign(new Error('E11000 duplicate key'), {
    code: 11000,
    codeName: 'DuplicateKey',
  });

  async function whyOf(
    command: AnyMongoCommand,
    options: { readonly check?: boolean; readonly error?: unknown } = {},
  ): Promise<unknown> {
    const harness = makeHarness();
    harness.driver.failUpdateManyWith(options.error ?? error);
    const source = () => query(new AggregateCommand('depots', [new MongoMatchStage(berlin)]));
    const operation = dataTransform('change-depots', {
      ...(options.check === true ? { check: { source, expect: 'notExists' } } : {}),
      run: () => query(command),
    });
    const result = await executeFromMigrationDirectory(harness, [operation], {
      dirName: '20261201T0000_change',
    });
    return failureFields(result.assertNotOk()).why;
  }

  it('says that inserted documents stay, and what a re-run does with and without a check', async () => {
    expect(await whyOf(insert)).toMatch(
      /^Documents inserted into collection \w+ before the error stay\. Delete them before you run the command again\. Without a check, a re-run inserts every document again/,
    );
    expect(await whyOf(insert, { check: true })).toMatch(
      /^Documents inserted into collection \w+ before the error stay\..* Otherwise a re-run skips the whole insert when its check finds one of them/,
    );
  });

  it('says that deleted documents stay removed', async () => {
    expect(await whyOf(new DeleteManyCommand('depots', berlin))).toMatch(
      /^Documents the delete removed before the error stay removed\. Fix what MongoDB names/,
    );
  });

  it.each<readonly [kind: string, command: AnyMongoCommand]>([
    ['insertOne', new InsertOneCommand('depots', { _id: 'berlin' })],
    ['updateOne', new UpdateOneCommand('depots', berlin, { $set: { a: 1 } }, true)],
    ['deleteOne', new DeleteOneCommand('depots', berlin)],
    ['findOneAndDelete', new FindOneAndDeleteCommand('depots', berlin)],
  ])('says that a failed %s changed no document', async (_kind, command) => {
    expect(await whyOf(command)).toMatch(
      /^The query changed no document\. Fix what MongoDB names; when it comes from the transform's query, /,
    );
  });

  it.each<readonly [name: string, error: object]>([
    ['could not confirm the write', { code: 64, result: { writeConcernError: { code: 64 } } }],
    ['was sent the write twice', { code: 10107, errorLabels: ['RetryableWriteError'] }],
  ])('does not say so when MongoDB %s', async (_name, fields) => {
    const failure = Object.assign(new Error('failed'), fields);
    expect(await whyOf(new DeleteOneCommand('depots', berlin), { error: failure })).toMatch(
      /^MongoDB may have made the change: .* Check collection \w+ before/,
    );
  });

  describe('because the validator of its collection rejects the document', () => {
    const fill = new UpdateManyCommand('depots', berlin, { $set: { status: 'open' } });
    const upsert = new UpdateOneCommand('depots', berlin, { $set: { status: 'open' } }, true);
    const validator = { bsonType: 'object' };

    async function adviceOn(
      command: AnyMongoCommand,
      ...later: readonly AnyMongoMigrationOperation[]
    ): Promise<unknown> {
      const harness = makeHarness();
      harness.driver.failUpdateManyWith(
        Object.assign(new Error('Document failed validation'), { code: 121 }),
      );
      const operation = dataTransform('fill', { run: () => query(command) });
      const result = await executeFromMigrationDirectory(harness, [operation, ...later], {
        dirName: '20261201T0000_change',
      });
      return failureFields(result.assertNotOk()).why;
    }

    it('says for an update to skip the validator that a later operation changes', async () => {
      expect(
        await adviceOn(fill, setValidation('depots', validator, { checkDocuments: true })),
      ).toContain(
        'with rawUpdateMany(collection, filter, update, { bypassDocumentValidation: true })',
      );
    });

    it.each<readonly [name: string, command: AnyMongoCommand, checkDocuments: boolean]>([
      ['an insert', upsert, true],
      ['an update, when that operation checks no document', fill, false],
    ])(
      'says for %s to run after the operation that changes it',
      async (_name, command, checkDocuments) => {
        expect(
          await adviceOn(command, setValidation('depots', validator, { checkDocuments })),
        ).toContain(
          'If what the query writes fits the new validator, put this data transform after that operation',
        );
      },
    );

    it('names the operation that changes the validator, and the collection after a rename', async () => {
      const change = setValidation('stations', validator);
      expect(await adviceOn(fill, renameCollection('depots', 'stations'), change)).toContain(
        `Operation ${change.id}, later in this migration, changes the validator of collection depots, which is called stations by then. If what the query writes fits the new validator, put this data transform after that operation in the migration's migration.ts, and write to collection stations in it.`,
      );
    });

    it('warns for an update of one document that rawUpdateMany changes every match', async () => {
      const one = new RawUpdateOneCommand('depots', {}, { $set: { city: 'Berlin' } });
      expect(
        await adviceOn(one, setValidation('depots', validator, { checkDocuments: true })),
      ).toContain('so the filter has to match only the one you mean');
    });

    it('says to change the query when no later operation changes the validator', async () => {
      expect(await adviceOn(fill)).toContain(
        "change the query in the migration's migration.ts so that what it writes fits the validator",
      );
    });
  });
});

describe('MongoMigrationRunner, a data transform whose check still finds documents', () => {
  async function failureOf(
    source: MongoQueryPlan,
    command: MongoQueryPlan['command'] = new DeleteManyCommand(
      'users',
      MongoFieldFilter.eq('status', null),
    ),
  ) {
    const harness = makeHarness();
    const found = [{ _id: 'berlin', documents: 2, documentId: 'berlin' }];
    harness.driver.queueResponse(found);
    harness.driver.queueResponse(found);
    harness.driver.queueResponse([]);
    harness.driver.queueResponse(found);
    harness.driver.queueResponse(found);
    const result = await executeFromMigrationDirectory(
      harness,
      [
        dataTransform('remove', {
          check: { source: () => source },
          run: () => ({ ...source, collection: command.collection, command }),
        }),
      ],
      { dirName: '20261201T0000_change' },
    );
    return failureFields(result.assertNotOk());
  }

  it('does not call a delete an update', async () => {
    const failure = await failureOf(makeCheckPlan());
    expect(failure).toMatchObject({
      message:
        'Operation data_transform.remove failed: after its run, 2 documents in collection users still match its check',
      why: expect.stringContaining('change what it runs in the migration'),
    });
  });

  it('names the update and the check as what can be wrong, and says that inc happens again', async () => {
    const { why } = await failureOf(makeCheckPlan(), makeRunPlan().command);
    expect(why).toContain('change the update in the migration');
    expect(why).toContain('change the filter of the check, and of the update');
    expect(why).toContain('Leave a changed document as it is if they no longer select it');
    expect(why).toContain('as inc does, undo the whole update in it first');
  });

  it('says for a copy that the check has to look for the copies', async () => {
    const copy = new RawAggregateCommand('users', [
      { $match: { status: null } },
      { $merge: { into: 'archive' } },
    ]);
    const { why } = await failureOf(makeCheckPlan(), copy);
    expect(why).toContain("in collection archive, with expect: 'notExists'");
    expect(why).not.toContain('update');
  });

  it('does not say so for a copy into another database, which a check cannot read', async () => {
    const copy = new RawAggregateCommand('users', [
      { $match: { status: null } },
      { $merge: { into: { db: 'backup', coll: 'archive' } } },
    ]);
    const { why } = await failureOf(makeCheckPlan(), copy);
    expect(why).not.toContain('archive');
    expect(why).toContain('change what it runs in the migration');
  });

  it('counts nothing when a later stage decides what the check finds', async () => {
    const source = makeCheckPlan();
    const failure = await failureOf({
      ...source,
      command: new RawAggregateCommand('users', [
        { $match: { status: null } },
        { $group: { _id: '$city', n: { $sum: 1 } } },
        { $match: { n: { $gt: 1 } } },
      ]),
    });
    expect(failure.message).toBe('Operation data_transform.remove failed during postcheck');
  });
});

describe('MongoMigrationRunner, a data transform whose check does not find what it inserted', () => {
  async function failureOf(command: MongoQueryPlan['command'], space?: string) {
    const harness = makeHarness();
    const result = await executeFromMigrationDirectory(
      harness,
      [
        dataTransform('add-depot', {
          check: { source: () => makeCheckPlan(), expect: 'notExists' },
          run: () => ({ ...makeRunPlan(), command }),
        }),
      ],
      { dirName: '20261201T0000_change', ...ifDefined('spaceId', space) },
    );
    return failureFields(result.assertNotOk());
  }

  it('says that the document stays, that each run adds another, and that both have to name the same one', async () => {
    expect(await failureOf(new RawInsertOneCommand('users', { name: 'Depot' }))).toMatchObject({
      code: 'MIGRATION.POSTCHECK_FAILED',
      message:
        'Operation data_transform.add-depot failed: after its insert, its check does not find the document it looks for',
      why: expect.stringMatching(
        /^What the insert wrote stays in collection users, and each further run inserts again, which adds another document.*have to name the same document, for example by the same _id/,
      ),
    });
  });

  it.each([
    ['the application', undefined],
    ['an extension', 'geo'],
  ])(
    'says for an upsert of %s not to remove a document that was there before',
    async (_, space) => {
      const { why } = await failureOf(
        new RawUpdateOneCommand('users', { _id: 1 }, { $set: { name: 'Depot' } }, { upsert: true }),
        space,
      );
      expect(why).toContain('What the upsert wrote stays in collection users');
      expect(why).toContain(
        'remove the document if the upsert inserted it, or undo the change if it was there before',
      );
    },
  );

  it('names no migration.ts for the migration of an extension', async () => {
    const { why } = await failureOf(new RawInsertOneCommand('users', { name: 'Depot' }), 'geo');
    expect(why).toContain('only a new version of the extension can change its operations');
    expect(why).not.toContain('migration.ts');
  });
});
