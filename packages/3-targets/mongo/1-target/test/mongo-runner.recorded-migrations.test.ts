import type { PrismaCollectionOperations } from '@internal/family-mongo/control-adapter';
import { ifDefined } from '@internal/utils/defined';
import { MongoNetworkError } from 'mongodb';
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
    /** An error of the driver for the update of a data transform. */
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

  const gone = renameCollection('gone', 'kept');

  it.each([
    ['keeps the failed check', true, { failedCheck: { operationId: gone.id, phase: 'precheck' } }],
    [
      'names only the operation in a run that began without a signature',
      false,
      { operationId: gone.id, failedCheck: undefined },
    ],
  ])(
    '%s, since the command line concludes from the failed check where the database is',
    async (_name, signed, meta) => {
      const failure = (await run([gone], { signed })).assertNotOk();

      expect(failure.code).toBe('MIGRATION.PRECHECK_FAILED');
      expect(failure.why).toContain(RECORDED);
      expect({ failedCheck: undefined, ...failure.meta }).toMatchObject(meta);
    },
  );

  it('names the recorded migration beside an error of the driver', async () => {
    const lost = new MongoNetworkError('connection closed');

    const failure = (await run([fill], { updateError: lost })).assertNotOk();

    expect(failure).toMatchObject({ code: 'MIGRATION.EXECUTION_FAILED', cause: lost });
    expect(failure.why).toContain(RECORDED);
  });

  describe('when the connection is lost outside an operation', () => {
    const lost = new MongoNetworkError('connection closed');
    const inDoubt = (name: string) =>
      `The write that records migration "${name}" failed, so it may be recorded or not. migration status shows whether it is still pending.`;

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

    await expect(stopped).rejects.toBe(lost);
    expect(harness.driver.executeCalls).toEqual([]);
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
