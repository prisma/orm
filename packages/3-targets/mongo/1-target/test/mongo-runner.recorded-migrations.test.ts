import type { PrismaCollectionOperations } from '@internal/family-mongo/control-adapter';
import { ifDefined } from '@internal/utils/defined';
import { structuredError } from '@internal/utils/structured-error';
import { MongoNetworkError, MongoServerError } from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  createCollection,
  dataTransform,
  dropCollection,
  rawAggregate,
  rawUpdateMany,
  renameCollection,
} from '../src/core/migrations/migration-factories';
import type { MongoMigrationRunnerExecuteOptions } from '../src/core/migrations/mongo-runner';
import {
  ALL_POLICY,
  makeContract,
  makeHarness,
  makePlan,
  NOOP_SIGNATURE_OPS,
} from './mongo-runner-harness';

const RECORDED =
  'Migration "001" finished and is recorded, so the next run starts at migration "002".';

const fill = dataTransform('fill', { run: () => rawUpdateMany('items', {}, { $set: { n: 1 } }) });

/** Runs a first migration that drops a collection, which has no check, and then one with `second`. */
function run(
  second: Parameters<typeof makePlan>[0],
  options: {
    readonly signed?: boolean;
    readonly updateError?: Error;
    readonly introspectError?: Error;
    /** Replaces the first migration, which drops a collection. */
    readonly first?: Parameters<typeof makePlan>[0];
    readonly recordOps?: Partial<PrismaCollectionOperations>;
  } & Pick<MongoMigrationRunnerExecuteOptions, 'callbacks'> = {},
) {
  const { signed = false, updateError, callbacks, first = [dropCollection('old')] } = options;
  const harness = makeHarness({
    ...ifDefined('introspectError', options.introspectError),
    prismaCollectionOps: {
      ...NOOP_SIGNATURE_OPS,
      readSignature: async () =>
        signed
          ? { storageHash: 'c0', profileHash: 'p', invariants: [], updatedAt: new Date(0) }
          : null,
      ...options.recordOps,
    },
  });
  if (updateError !== undefined) harness.driver.failUpdateManyWith(updateError);
  harness.inspectionExecutor.collections = [{ name: 'orders' }];
  const migrations = [first, second];
  return harness.runner.execute({
    plan: { ...makePlan(migrations.flat()), origin: signed ? { storageHash: 'c0' } : null },
    migrationEdges: migrations.map((operations, index) => ({
      dirName: `00${index + 1}`,
      migrationHash: `h${index + 1}`,
      from: index === 0 && !signed ? '' : `c${index}`,
      to: index === 1 ? 'dest' : `c${index + 1}`,
      operationCount: operations.length,
    })),
    destinationContract: makeContract('dest'),
    policy: ALL_POLICY,
    frameworkComponents: [],
    ...(callbacks === undefined ? {} : { callbacks }),
  });
}

describe('MongoMigrationRunner, a run planned for a database without a signature that has one by now', () => {
  /** Runs one migration from the empty contract in `spaceId`, on a database signed at another contract. */
  async function late(spaceId: string) {
    const harness = makeHarness({
      prismaCollectionOps: {
        ...NOOP_SIGNATURE_OPS,
        readSignature: async () => ({
          storageHash: 'c2',
          profileHash: 'p',
          invariants: [],
          updatedAt: new Date(0),
        }),
      },
    });
    const result = await harness.runner.execute({
      plan: { ...makePlan([fill]), spaceId },
      migrationEdges: [
        { dirName: '001', migrationHash: 'h1', from: '', to: 'dest', operationCount: 1 },
      ],
      destinationContract: makeContract('dest'),
      policy: ALL_POLICY,
      frameworkComponents: [],
    });
    expect(harness.driver.executeCalls).toEqual([]);
    return result.assertNotOk();
  }

  it.each(['app', 'audit'])(
    'reports a concurrent change, as a fact, in space %s',
    async (space) => {
      expect(await late(space)).toMatchObject({
        code: 'MIGRATION.CONCURRENT_CHANGE',
        message:
          'Migration "001" starts at the empty contract, but the database is at contract c2.',
        why: 'Another command, such as db migrate or db sign, has changed the contract that is recorded for this database since this run was planned. The failed apply changed nothing.',
        meta: {
          reason: 'storageHash',
          spaceId: space,
          expectedStorageHash: null,
          foundStorageHash: 'c2',
          destinationStorageHash: 'dest',
          databaseUnchanged: true,
        },
      });
    },
  );

  it("keeps the code on which Prisma's own space is read again and finished", async () => {
    expect(await late('_prisma')).toMatchObject({ code: 'MIGRATION.SIGNATURE_ORIGIN_MISMATCH' });
  });
});

describe('MongoMigrationRunner, a run whose second migration stops', () => {
  it('names the recorded migration, and what a re-run repeats of the one that stopped only', async () => {
    const { why } = (await run([createCollection('orders')], { signed: true })).assertNotOk();

    expect(why).toContain('operations that already ran are skipped');
    expect(why).not.toContain('an operation with no check');
    expect(why).toContain(RECORDED);
  });

  it('keeps the failed check, also when the run began without a signature', async () => {
    const gone = renameCollection('gone', 'kept');

    const failure = (await run([gone])).assertNotOk();

    expect(failure).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      meta: { failedCheck: { operationId: gone.id, phase: 'precheck' } },
    });
    expect(failure.why).toContain(RECORDED);
  });

  it('names the recorded migration beside an error that has a code of its own', async () => {
    const refused = structuredError('CONTRACT.INDEX_STATE_READ_FAILED', 'Could not read', {
      why: 'The user lacks the permission.',
    });

    await expect(run([fill], { introspectError: refused })).rejects.toMatchObject({
      code: 'CONTRACT.INDEX_STATE_READ_FAILED',
      why: expect.stringContaining(RECORDED),
      meta: { databaseUnchanged: false },
    });
  });

  it('names the recorded migration beside an error of the driver', async () => {
    const lost = new MongoNetworkError('connection closed');

    const failure = (await run([fill], { updateError: lost })).assertNotOk();

    expect(failure).toMatchObject({ code: 'MIGRATION.EXECUTION_FAILED', cause: lost });
    expect(failure.why).toContain(RECORDED);
  });

  describe('when the connection is lost outside an operation', () => {
    const lost = new MongoNetworkError('connection closed');
    const inDoubt = (name: string) =>
      `All operations of migration "${name}" finished, but an error occurred while it was being recorded, so it may be recorded or not.`;

    /** Loses the connection at the call of a write with this number, counted from 1. */
    const losesCall = (number: number) => {
      let calls = 0;
      return () => {
        calls += 1;
        return calls === number ? Promise.reject(lost) : Promise.resolve(true);
      };
    };

    it('names the recorded migration and the next start when the schema was being compared', async () => {
      const failure = (await run([fill], { introspectError: lost })).assertNotOk();

      expect(failure).toMatchObject({ code: 'MIGRATION.EXECUTION_FAILED', cause: lost });
      expect(failure.why).toContain(RECORDED);
    });

    it('names both when a ledger entry was being written, since the signature has not moved', async () => {
      const writeLedgerEntries = losesCall(2);
      const failure = (
        await run([fill], {
          recordOps: { writeLedgerEntries: async () => void (await writeLedgerEntries()) },
        })
      ).assertNotOk();

      expect(failure.why).toContain(RECORDED);
      expect(failure.why).not.toContain('may be recorded or not');
    });

    it('names no start when the signature was being written, since nobody knows whether that arrived', async () => {
      const failure = (
        await run([fill], { recordOps: { updateSignature: losesCall(1) } })
      ).assertNotOk();

      expect(failure.why).toContain(`Migration "001" finished and is recorded. ${inDoubt('002')}`);
      expect(failure.why).not.toContain('the next run starts');
    });

    it('says the same of the first migration', async () => {
      const failure = (
        await run([fill], { recordOps: { initSignature: losesCall(1) } })
      ).assertNotOk();

      expect(failure.why).toContain(inDoubt('001'));
      expect(failure.why).not.toMatch(/is recorded|the next run starts/);
    });

    it('still warns that a copy of the migration that is not recorded runs again', async () => {
      const copy = dataTransform('move', {
        run: () => rawAggregate('target', [{ $unionWith: 'source' }, { $out: 'target' }]),
      });

      const failure = (
        await run([dropCollection('source')], {
          first: [copy],
          recordOps: { writeLedgerEntries: () => Promise.reject(lost) },
        })
      ).assertNotOk();

      expect(failure.why).toContain('the copy has no check, so it runs again');
    });
  });

  it('passes on an error of an operation that neither MongoDB nor its driver raised', async () => {
    const bug = new TypeError('undefined is not a function');

    await expect(run([fill], { updateError: bug })).rejects.toBe(bug);
  });

  it('says nothing of a copy that has not begun when the record before it fails', async () => {
    const lost = new MongoNetworkError('connection closed');
    const harness = makeHarness({
      prismaCollectionOps: {
        ...NOOP_SIGNATURE_OPS,
        writeLedgerEntries: () => Promise.reject(lost),
      },
    });
    const copy = dataTransform('copy', { run: () => rawAggregate('items', [{ $out: 'archive' }]) });

    const stopped = harness.runner.execute({
      plan: makePlan([copy]),
      migrationEdges: [
        { dirName: '001', migrationHash: 'h1', from: '', to: 'c1', operationCount: 0 },
        { dirName: '002', migrationHash: 'h2', from: 'c1', to: 'dest', operationCount: 1 },
      ],
      destinationContract: makeContract('dest'),
      policy: ALL_POLICY,
      frameworkComponents: [],
    });

    const failure = (await stopped).assertNotOk();
    expect({ message: failure.message, why: failure.why }).toEqual({
      message:
        'The run stopped before it ran an operation of contract space "app": connection closed',
      why: 'No operation of this run changed the database, but the records that Prisma keeps for itself there may have changed.',
    });
    expect(failure.meta.databaseUnchanged).toBe(false);
    expect(harness.driver.executeCalls).toEqual([]);
  });

  it('stores an invariant once that two migrations found done provide', async () => {
    const provides = (name: string) => ({
      ...dataTransform(name, { invariantId: 'filled', run: () => rawUpdateMany('items', {}, {}) }),
      postcheck: [],
    });
    const stored: unknown[] = [];
    const harness = makeHarness({
      prismaCollectionOps: {
        ...NOOP_SIGNATURE_OPS,
        initSignature: async (_space, { invariants }) => {
          stored.push(invariants);
          return true;
        },
      },
    });
    const edge = (number: number, to: string, operationCount: number) => ({
      dirName: `00${number}`,
      migrationHash: `h${number}`,
      from: number === 1 ? '' : `c${number - 1}`,
      to,
      operationCount,
    });

    await harness.runner.execute({
      plan: makePlan([provides('one'), provides('two'), fill]),
      migrationEdges: [edge(1, 'c1', 1), edge(2, 'c2', 1), edge(3, 'dest', 1)],
      destinationContract: makeContract('dest'),
      policy: ALL_POLICY,
      frameworkComponents: [],
    });

    expect(stored).toEqual([['filled']]);
  });

  it('passes on an error of a callback as it is', async () => {
    const broke = new Error('the progress display broke');

    await expect(
      run([fill], {
        callbacks: {
          onOperationComplete: ({ id }) => {
            if (id === fill.id) throw broke;
          },
        },
      }),
    ).rejects.toBe(broke);
  });
});

describe('MongoMigrationRunner, an error of the driver before any migration is recorded', () => {
  const lost = new MongoNetworkError('connection closed');
  const MAY_HAVE_RUN =
    'MongoDB may have carried out this operation all the same, in whole or in part.';

  /** Runs one migration. `db init` and `db update` plan one without a directory. */
  function runOne(
    operations: Parameters<typeof makePlan>[0],
    options: {
      readonly dirName?: string;
      readonly spaceId?: string;
      readonly copyError?: Error;
      readonly updateError?: Error;
      readonly ddlError?: Error;
      readonly readSignature?: PrismaCollectionOperations['readSignature'];
    },
  ) {
    const harness = makeHarness({
      ...ifDefined('ddlError', options.ddlError),
      prismaCollectionOps: {
        ...NOOP_SIGNATURE_OPS,
        ...ifDefined('readSignature', options.readSignature),
      },
    });
    if (options.updateError !== undefined) harness.driver.failUpdateManyWith(options.updateError);
    if (options.copyError !== undefined) harness.driver.failAggregateWith(options.copyError);
    return harness.runner.execute({
      plan: { ...makePlan(operations), ...ifDefined('spaceId', options.spaceId) },
      migrationEdges: [
        {
          dirName: options.dirName ?? '001',
          migrationHash: 'h1',
          from: '',
          to: 'dest',
          operationCount: operations.length,
        },
      ],
      destinationContract: makeContract('dest'),
      policy: ALL_POLICY,
      frameworkComponents: [],
    });
  }

  it.each([
    { of: 'the first migration', dirName: '001' },
    { of: 'the plan of db init or db update', dirName: '' },
  ])('says that the first operation of $of may have changed the database', async ({ dirName }) => {
    const failure = (await runOne([fill], { dirName, updateError: lost })).assertNotOk();

    expect(failure).toMatchObject({
      code: 'MIGRATION.EXECUTION_FAILED',
      message: `Operation ${fill.id} failed: connection closed`,
      why: expect.stringContaining(MAY_HAVE_RUN),
      meta: { databaseUnchanged: false },
      cause: lost,
    });
    expect(failure.why).not.toContain('changed nothing');
  });

  it('says the same of a command whose answer was lost', async () => {
    const failure = (await runOne([createCollection('orders')], { ddlError: lost })).assertNotOk();

    expect(failure.why).toContain(MAY_HAVE_RUN);
    expect(failure.meta.databaseUnchanged).toBe(false);
  });

  it('says that nothing changed when MongoDB refused the first command', async () => {
    const refused = new MongoServerError({ ok: 0, code: 13, errmsg: 'not authorized' });

    const failure = (
      await runOne([createCollection('orders')], { ddlError: refused })
    ).assertNotOk();

    expect(failure.code).toBe('MIGRATION.EXECUTION_FAILED');
    expect(failure.why).not.toContain(MAY_HAVE_RUN);
    expect(failure.meta.databaseUnchanged).toBe(true);
  });

  it('says that nothing changed when the signature was being read', async () => {
    const failure = (
      await runOne([fill], { readSignature: () => Promise.reject(lost) })
    ).assertNotOk();

    expect(failure).toMatchObject({
      code: 'MIGRATION.EXECUTION_FAILED',
      message:
        'The run stopped before it ran an operation of contract space "app": connection closed',
      why: 'The failed apply changed nothing.',
      meta: { databaseUnchanged: true },
    });
  });

  it("passes on an error that MongoDB did not raise in Prisma's own space, too", async () => {
    const bug = new TypeError('undefined is not a function');

    await expect(
      runOne([createCollection('orders')], { spaceId: '_prisma', ddlError: bug }),
    ).rejects.toBe(bug);
  });

  it("passes on such an error while a copy of Prisma's own space runs", async () => {
    const bug = new TypeError('undefined is not a function');
    const copy = dataTransform('move', {
      run: () =>
        rawAggregate('_prisma_migrations', [
          { $merge: { into: 'prisma_ledger', whenMatched: 'keepExisting' } },
        ]),
    });

    await expect(runOne([copy], { spaceId: '_prisma', copyError: bug })).rejects.toBe(bug);
  });
});
