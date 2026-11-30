import { SqlConnectionError, SqlQueryError } from '@internal/sql-errors';
import type { SignatureReadResult, SqlDriver } from '@internal/sql-relational-core/ast';
import { structuredError } from '@internal/utils/structured-error';
import { describe, expect, it, vi } from 'vitest';
import {
  buildRuntime,
  createDriver,
  createPlan,
  expectedHashes as expected,
  signatureRecord,
} from './signature-verification-fixture';

/**
 * Pins how `verifyContractSignature` in `sql-runtime.ts` treats a signature it cannot use: a read that reached
 * the database and failed, or a row that cannot be decoded, logs one warning, uses up the check
 * and lets the query run; a read that could not reach the database rejects the call with the
 * driver's own error and leaves the check for the next call. A `log.warn` that throws never
 * affects a call.
 */

function failingRuntime(failure: unknown, driver?: SqlDriver) {
  const readSignatureSpy = vi.fn().mockRejectedValue(failure);
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const runtime = buildRuntime({
    signatureResult: { kind: 'absent' },
    log,
    readSignatureSpy,
    ...(driver ? { driver } : {}),
  });
  return { runtime, log, readSignatureSpy };
}

function unreachableDriver(failure: unknown): SqlDriver {
  const driver = createDriver();
  vi.mocked(driver.query).mockImplementation(() => {
    throw failure;
  });
  return driver;
}

describe('when the signature cannot be read', () => {
  it('warns with CONTRACT.SIGNATURE_READ_FAILED and runs the query', async () => {
    const { runtime, log } = failingRuntime(
      structuredError(
        'CONTRACT.SIGNATURE_READ_FAILED',
        'Database error while reading contract signature',
        {
          why: 'permission denied for table _prisma_marker',
        },
      ),
    );

    const rows = await runtime.query(createPlan()).toArray();

    expect(rows).toEqual([{}]);
    expect(log.warn.mock.calls).toEqual([
      [
        {
          code: 'CONTRACT.SIGNATURE_READ_FAILED',
          scope: 'signature-verification',
          expected,
          actual: null,
          message: 'Contract signature could not be read from database',
          error: {
            code: 'CONTRACT.SIGNATURE_READ_FAILED',
            message: 'Database error while reading contract signature',
            why: 'permission denied for table _prisma_marker',
          },
        },
      ],
    ]);
  });

  it('warns with CONTRACT.SIGNATURE_ROW_CORRUPT and runs the query when the signature row cannot be decoded', async () => {
    const { runtime, log } = failingRuntime(
      structuredError('CONTRACT.SIGNATURE_ROW_CORRUPT', 'Signature row is corrupt', {
        why: 'storage_hash is not a string',
      }),
    );

    const rows = await runtime.query(createPlan()).toArray();

    expect(rows).toEqual([{}]);
    expect(log.warn.mock.calls).toEqual([
      [
        {
          code: 'CONTRACT.SIGNATURE_ROW_CORRUPT',
          scope: 'signature-verification',
          expected,
          actual: null,
          message: 'Contract signature in database could not be decoded',
          error: {
            code: 'CONTRACT.SIGNATURE_ROW_CORRUPT',
            message: 'Signature row is corrupt',
            why: 'storage_hash is not a string',
          },
        },
      ],
    ]);
  });

  it('warns with CONTRACT.SIGNATURE_READ_FAILED, runs the statement and reads no more when a driver error about the statement passes through', async () => {
    const { runtime, log, readSignatureSpy } = failingRuntime(
      structuredError('DRIVER.QUERY_FAILED', 'relation "_prisma_marker" is locked'),
    );

    await expect(runtime.execute(createPlan())).resolves.toEqual({ affectedRows: 0 });
    await expect(runtime.execute(createPlan())).resolves.toEqual({ affectedRows: 0 });

    expect(readSignatureSpy).toHaveBeenCalledOnce();
    expect(log.warn.mock.calls).toEqual([
      [
        {
          code: 'CONTRACT.SIGNATURE_READ_FAILED',
          scope: 'signature-verification',
          expected,
          actual: null,
          message: 'Contract signature could not be read from database',
          error: { code: 'DRIVER.QUERY_FAILED', message: 'relation "_prisma_marker" is locked' },
        },
      ],
    ]);
  });

  it('warns with CONTRACT.SIGNATURE_READ_FAILED, runs the query and reads no more when the read statement fails on the database', async () => {
    const { runtime, log, readSignatureSpy } = failingRuntime(
      new SqlQueryError('column signature.invariants does not exist', { sqlState: '42703' }),
    );

    await expect(runtime.query(createPlan()).toArray()).resolves.toEqual([{}]);
    await expect(runtime.query(createPlan()).toArray()).resolves.toEqual([{}]);

    expect(readSignatureSpy).toHaveBeenCalledOnce();
    expect(log.warn.mock.calls).toEqual([
      [
        {
          code: 'CONTRACT.SIGNATURE_READ_FAILED',
          scope: 'signature-verification',
          expected,
          actual: null,
          message: 'Contract signature could not be read from database',
          error: { message: 'column signature.invariants does not exist' },
        },
      ],
    ]);
  });

  it('warns and reads no more when the signature reader wrapped a statement error in CONTRACT.SIGNATURE_READ_FAILED', async () => {
    const statementError = new SqlQueryError('permission denied for table signature', {
      sqlState: '42501',
    });
    const { runtime, log, readSignatureSpy } = failingRuntime(
      structuredError(
        'CONTRACT.SIGNATURE_READ_FAILED',
        'Database error while reading contract signature',
        {
          why: statementError.message,
          cause: statementError,
        },
      ),
    );

    await expect(runtime.query(createPlan()).toArray()).resolves.toEqual([{}]);
    await expect(runtime.query(createPlan()).toArray()).resolves.toEqual([{}]);

    expect(readSignatureSpy).toHaveBeenCalledOnce();
    expect(log.warn.mock.calls).toEqual([
      [
        {
          code: 'CONTRACT.SIGNATURE_READ_FAILED',
          scope: 'signature-verification',
          expected,
          actual: null,
          message: 'Contract signature could not be read from database',
          error: {
            code: 'CONTRACT.SIGNATURE_READ_FAILED',
            message: 'Database error while reading contract signature',
            why: 'permission denied for table signature',
          },
        },
      ],
    ]);
  });

  it('warns with CONTRACT.SIGNATURE_READ_FAILED when the read throws something other than an Error', async () => {
    const { runtime, log } = failingRuntime('socket hang up');

    await runtime.query(createPlan()).toArray();

    expect(log.warn.mock.calls).toEqual([
      [
        {
          code: 'CONTRACT.SIGNATURE_READ_FAILED',
          scope: 'signature-verification',
          expected,
          actual: null,
          message: 'Contract signature could not be read from database',
          error: { message: 'socket hang up' },
        },
      ],
    ]);
  });

  it('does not repeat a failed check on later queries', async () => {
    const { runtime, log, readSignatureSpy } = failingRuntime(new Error('connection reset'));

    await runtime.query(createPlan()).toArray();
    await runtime.query(createPlan()).toArray();
    await runtime.execute(createPlan());

    expect(readSignatureSpy).toHaveBeenCalledOnce();
    expect(log.warn).toHaveBeenCalledOnce();
  });

  it('single-flights a failing signature read under concurrent first queries', async () => {
    let failSignature: (error: Error) => void = () => {};
    const signaturePromise = new Promise<SignatureReadResult>((_, reject) => {
      failSignature = reject;
    });
    const readSignatureSpy = vi.fn().mockImplementation(() => signaturePromise);
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const runtime = buildRuntime({ signatureResult: { kind: 'absent' }, log, readSignatureSpy });

    const inflight = [
      runtime.query(createPlan()).toArray(),
      runtime.query(createPlan()).toArray(),
      runtime.execute(createPlan()),
    ];

    failSignature(new Error('connection reset'));
    await expect(Promise.all(inflight)).resolves.toEqual([[{}], [{}], { affectedRows: 0 }]);

    expect(readSignatureSpy).toHaveBeenCalledOnce();
    expect(log.warn).toHaveBeenCalledOnce();
  });
});

describe('when the signature read cannot reach the database', () => {
  const refused = new SqlConnectionError('connect ECONNREFUSED 127.0.0.1:5432', {
    transient: false,
  });
  const notConnected = structuredError('DRIVER.NOT_CONNECTED', 'Postgres driver is not connected');
  const connectionFailed = structuredError(
    'DRIVER.CONNECTION_FAILED',
    'Database connection failed',
  );
  const connectionFailures = [
    ['a SqlConnectionError', refused, refused],
    [
      'a SqlConnectionError the signature reader wrapped in CONTRACT.SIGNATURE_READ_FAILED',
      refused,
      structuredError(
        'CONTRACT.SIGNATURE_READ_FAILED',
        'Database error while reading contract signature',
        {
          why: refused.message,
          cause: refused,
        },
      ),
    ],
    ['DRIVER.NOT_CONNECTED', notConnected, notConnected],
    ['DRIVER.CONNECTION_FAILED', connectionFailed, connectionFailed],
  ] as const;

  it.each(connectionFailures)(
    'rejects the call with the driver error unchanged after %s and warns about nothing',
    async (_, driverError, readFailure) => {
      const driver = unreachableDriver(driverError);
      const { runtime, log } = failingRuntime(readFailure, driver);

      await expect(runtime.query(createPlan()).toArray()).rejects.toBe(driverError);
      expect(driver.query).not.toHaveBeenCalled();

      expect(log.warn).not.toHaveBeenCalled();
    },
  );

  it.each(connectionFailures)(
    'checks the signature again on the next call after %s',
    async (_, driverError, readFailure) => {
      const readSignatureSpy = vi
        .fn()
        .mockRejectedValueOnce(readFailure)
        .mockResolvedValue({ kind: 'present', record: signatureRecord({ storageHash: 'stale' }) });
      const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
      const runtime = buildRuntime({ signatureResult: { kind: 'absent' }, log, readSignatureSpy });

      await expect(runtime.query(createPlan()).toArray()).rejects.toBe(driverError);
      await expect(runtime.query(createPlan()).toArray()).resolves.toEqual([{}]);
      await expect(runtime.query(createPlan()).toArray()).resolves.toEqual([{}]);

      expect(readSignatureSpy).toHaveBeenCalledTimes(2);
      expect(log.warn.mock.calls).toEqual([
        [
          {
            code: 'CONTRACT.SIGNATURE_MISMATCH',
            scope: 'signature-verification',
            expected,
            actual: { storageHash: 'stale', profileHash: 'test-profile' },
            message: "The database is signed with a different contract than the runtime's",
          },
        ],
      ]);
    },
  );

  it('rejects every concurrent first call with the same error after one read', async () => {
    const failure = new SqlConnectionError('Connection terminated due to connection timeout');
    const { runtime, log, readSignatureSpy } = failingRuntime(failure);

    const results = await Promise.allSettled([
      runtime.query(createPlan()).toArray(),
      runtime.execute(createPlan()),
    ]);

    expect(results).toEqual([
      { status: 'rejected', reason: failure },
      { status: 'rejected', reason: failure },
    ]);
    expect(readSignatureSpy).toHaveBeenCalledOnce();
    expect(log.warn).not.toHaveBeenCalled();
  });
});

describe('when log.warn throws', () => {
  const warningCases = [
    ['a missing signature', { kind: 'absent' }],
    [
      'a mismatched signature',
      { kind: 'present', record: signatureRecord({ storageHash: 'stale' }) },
    ],
  ] as const;

  function throwingLog() {
    return {
      info: vi.fn(),
      warn: vi.fn().mockImplementationOnce(() => {
        throw new Error('logger exploded');
      }),
      error: vi.fn(),
    };
  }

  it.each(warningCases)('runs the first and later queries for %s', async (_, signatureResult) => {
    const readSignatureSpy = vi.fn().mockResolvedValue(signatureResult);
    const log = throwingLog();
    const runtime = buildRuntime({ signatureResult, log, readSignatureSpy });

    await expect(runtime.query(createPlan()).toArray()).resolves.toEqual([{}]);
    await expect(runtime.query(createPlan()).toArray()).resolves.toEqual([{}]);

    expect(readSignatureSpy).toHaveBeenCalledOnce();
    expect(log.warn).toHaveBeenCalledOnce();
  });

  it.each([
    ['a read failure', new Error('permission denied for table _prisma_marker')],
    [
      'a corrupt signature row',
      structuredError('CONTRACT.SIGNATURE_ROW_CORRUPT', 'Signature row is corrupt'),
    ],
  ] as const)('runs the first and later queries for %s', async (_, failure) => {
    const readSignatureSpy = vi.fn().mockRejectedValue(failure);
    const log = throwingLog();
    const runtime = buildRuntime({ signatureResult: { kind: 'absent' }, log, readSignatureSpy });

    await expect(runtime.query(createPlan()).toArray()).resolves.toEqual([{}]);
    await expect(runtime.query(createPlan()).toArray()).resolves.toEqual([{}]);

    expect(readSignatureSpy).toHaveBeenCalledOnce();
    expect(log.warn).toHaveBeenCalledOnce();
  });
});
