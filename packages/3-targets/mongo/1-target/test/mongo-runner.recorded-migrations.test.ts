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
  } & Pick<MongoMigrationRunnerExecuteOptions, 'callbacks'> = {},
) {
  const { signed = false, updateError, callbacks } = options;
  const harness = makeHarness({
    prismaCollectionOps: {
      ...NOOP_SIGNATURE_OPS,
      readSignature: async () =>
        signed
          ? { storageHash: 'c0', profileHash: 'p', invariants: [], updatedAt: new Date(0) }
          : null,
    },
  });
  if (updateError !== undefined) harness.driver.failUpdateManyWith(updateError);
  harness.inspectionExecutor.collections = [{ name: 'orders' }];
  const migrations = [[dropCollection('old')], second];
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
