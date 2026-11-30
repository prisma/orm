import { MongoServerError, MongoWriteConcernError } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { createCollection, createIndex } from '../src/core/migrations/migration-factories';
import { execute, failureFields, makeHarness } from './mongo-runner-harness';

const checksOff = { prechecks: false, postchecks: false, idempotencyChecks: false };

describe('MongoMigrationRunner, a DDL command MongoDB answers with an error', () => {
  it('fails the apply naming the error when MongoDB refused the command outright', async () => {
    const refusal = new MongoServerError({
      ok: 0,
      code: 72,
      codeName: 'InvalidOptions',
      errmsg: "app.readings: 'timeseries' is not allowed with 'validator'",
    });
    const harness = makeHarness({ ddlError: refusal });

    const failure = (await execute(harness, [createCollection('readings')])).assertNotOk();

    expect({ ...failureFields(failure), cause: failure.cause }).toEqual({
      code: 'MIGRATION.EXECUTION_FAILED',
      message:
        "Operation collection.readings.create failed: MongoDB refused the command with error 72 (InvalidOptions): app.readings: 'timeseries' is not allowed with 'validator'",
      why: 'Fix what MongoDB names, then run the command again; operations that already ran are skipped. The failed apply changed nothing.',
      meta: {
        operationId: 'collection.readings.create',
        mongoCode: 72,
        codeName: 'InvalidOptions',
        databaseUnchanged: true,
      },
      cause: refusal,
    });
  });

  it.each([
    {
      error: 'a write concern error, after which the command may have been applied',
      thrown: new MongoWriteConcernError({
        ok: 1,
        writeConcernError: {
          code: 64,
          codeName: 'WriteConcernFailed',
          errmsg: 'waiting for replication timed out',
          errInfo: { wtimeout: true },
        },
      }),
    },
    {
      error: 'a server error carrying a retryable write label',
      thrown: new MongoServerError({
        ok: 0,
        code: 9001,
        codeName: 'SocketException',
        errmsg: 'socket closed',
        errorLabels: ['RetryableWriteError'],
      }),
    },
    {
      error: 'a server error carrying a transient transaction label',
      thrown: new MongoServerError({
        ok: 0,
        code: 251,
        codeName: 'NoSuchTransaction',
        errmsg: 'transaction aborted',
        errorLabels: ['TransientTransactionError'],
      }),
    },
    {
      error: 'an error that does not come from the server',
      thrown: Object.assign(new Error('connection closed'), { code: 6, errmsg: 'host gone' }),
    },
  ])('throws $error as it is', async ({ thrown }) => {
    const harness = makeHarness({ ddlError: thrown });

    await expect(execute(harness, [createCollection('readings')], checksOff)).rejects.toBe(thrown);
  });

  it.each([
    [91, 'ShutdownInProgress'],
    [189, 'PrimarySteppedDown'],
    [10107, 'NotWritablePrimary'],
    [11600, 'InterruptedAtShutdown'],
    [11601, 'Interrupted'],
    [11602, 'InterruptedDueToReplStateChange'],
    [13435, 'NotPrimaryNoSecondaryOk'],
    [13436, 'NotPrimaryOrSecondary'],
    [50, 'MaxTimeMSExpired'],
    [262, 'ExceededTimeLimit'],
  ])(
    'throws an unlabelled error %i (%s), since the command may still complete',
    async (code, codeName) => {
      const thrown = new MongoServerError({ ok: 0, code, codeName, errmsg: codeName });
      const harness = makeHarness({ ddlError: thrown });

      await expect(
        execute(harness, [createIndex('readings', [{ field: 'at', direction: 1 }])], checksOff),
      ).rejects.toBe(thrown);
    },
  );
});
