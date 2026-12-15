import { instantiateExecutionStack } from '@internal/framework-components/test/execution';
import { SqlConnectionError } from '@internal/sql-errors';
import type {
  ContractSignatureReadResult,
  SqlConnection,
  SqlDriver,
  SqlExecuteRequest,
  SqlQueryable,
} from '@internal/sql-relational-core/ast';
import { RawQueryAst } from '@internal/sql-relational-core/ast';
import type { AffectedCount } from '@internal/sql-relational-core/expression';
import type { SqlQueryPlan } from '@internal/sql-relational-core/plan';
import { planFromAst } from '@internal/sql-relational-core/plan';
import { describe, expect, it, vi } from 'vitest';
import { createSqlExecutionStack } from '../src/sql-context';
import { SqlRuntimeBase, withTransaction } from '../src/sql-runtime';
import {
  createStubAdapter,
  createTestAdapterDescriptor,
  createTestContext,
  createTestContract,
  createTestTargetDescriptor,
  type StubAdapter,
} from './utils';

const contract = createTestContract({ storageHash: 'signature-before-connection' });

class RawConnectionRuntime extends SqlRuntimeBase {
  rawConnection(): Promise<SqlConnection> {
    return this.ea_acquireRawConnection();
  }
}

type ReadSignature = (queryable: SqlQueryable) => Promise<ContractSignatureReadResult>;

function setup(options: { readSignature?: ReadSignature; verifyContractSignature?: false } = {}) {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const calls: string[] = [];
  const readSignature = vi.fn<ReadSignature>(
    options.readSignature ??
      (async () => {
        calls.push('signature');
        return { kind: 'absent' };
      }),
  );

  function queryable(name: string) {
    return {
      query: vi.fn().mockImplementation(async function* (_request: SqlExecuteRequest) {
        calls.push(`${name}.query`);
        yield { id: 1 };
      }),
      execute: vi.fn().mockImplementation(async (_request: SqlExecuteRequest) => {
        calls.push(`${name}.execute`);
        return { affectedRows: 1 };
      }),
    };
  }

  const transaction = {
    ...queryable('transaction'),
    commit: vi.fn().mockResolvedValue(undefined),
    rollback: vi.fn().mockResolvedValue(undefined),
    savepoint: vi.fn().mockRejectedValue(new Error('savepoint is not stubbed')),
  };
  const connection = {
    ...queryable('connection'),
    release: vi.fn().mockResolvedValue(undefined),
    destroy: vi.fn().mockResolvedValue(undefined),
    beginTransaction: vi.fn().mockResolvedValue(transaction),
  };
  const acquireConnection = vi.fn().mockImplementation(async () => {
    calls.push('acquire');
    return connection;
  });
  const driver: SqlDriver = {
    ...queryable('driver'),
    connect: vi.fn().mockResolvedValue(undefined),
    acquireConnection,
    close: vi.fn().mockResolvedValue(undefined),
  };

  const base = createStubAdapter();
  const adapter: StubAdapter = { ...base, profile: { ...base.profile, readSignature } };
  const stack = createSqlExecutionStack({
    target: createTestTargetDescriptor(),
    adapter: createTestAdapterDescriptor(adapter),
    extensions: [],
  });
  const runtime = new RawConnectionRuntime({
    context: createTestContext(contract, adapter),
    adapter: instantiateExecutionStack(stack).adapter,
    driver,
    log,
    ...(options.verifyContractSignature === false ? { verifyContractSignature: false } : {}),
  });
  return { runtime, driver, readSignature, acquireConnection, connection, calls, log };
}

function affectedCountPlan(): SqlQueryPlan<AffectedCount> {
  return planFromAst(RawQueryAst.affectedCount(['update "user" set seen = now()']), contract);
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (reason: unknown) => void = () => {};
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

function afterPendingWork(): Promise<void> {
  return new Promise((settle) => setTimeout(settle, 5));
}

describe('the contract signature check before a connection is taken', () => {
  it('reads the signature through the driver before connection() acquires one', async () => {
    const { runtime, driver, readSignature, calls } = setup();

    const connection = await runtime.connection();
    await connection.execute(affectedCountPlan());
    await connection.release();

    expect(readSignature.mock.calls).toEqual([[driver]]);
    expect(calls).toEqual(['signature', 'acquire', 'connection.execute']);
  });

  it('reads the signature through the driver before a transaction acquires its connection', async () => {
    const { runtime, driver, readSignature, calls } = setup();

    await withTransaction(runtime, (tx) => tx.execute(affectedCountPlan()));

    expect(readSignature.mock.calls).toEqual([[driver]]);
    expect(calls).toEqual(['signature', 'acquire', 'transaction.execute']);
  });

  it("reads the signature through the driver before a subclass's raw connection is acquired", async () => {
    const { runtime, driver, readSignature, calls } = setup();

    const raw = await runtime.rawConnection();
    await raw.execute({ sql: 'select 1' });

    expect(readSignature.mock.calls).toEqual([[driver]]);
    expect(calls).toEqual(['signature', 'acquire', 'connection.execute']);
  });

  it('acquires no connection while the signature read is still running', async () => {
    const signatureRead = deferred<ContractSignatureReadResult>();
    const { runtime, acquireConnection } = setup({ readSignature: () => signatureRead.promise });

    const opening = runtime.connection();
    await afterPendingWork();
    expect(acquireConnection).not.toHaveBeenCalled();

    signatureRead.resolve({ kind: 'absent' });
    await (await opening).release();
    expect(acquireConnection).toHaveBeenCalledOnce();
  });

  it('shares one signature read among concurrent first calls of every kind', async () => {
    const signatureRead = deferred<ContractSignatureReadResult>();
    const { runtime, readSignature, acquireConnection } = setup({
      readSignature: () => signatureRead.promise,
    });

    const first = Promise.all([
      runtime.connection().then((connection) => connection.release()),
      withTransaction(runtime, (tx) => tx.execute(affectedCountPlan())),
      runtime.rawConnection().then((raw) => raw.release()),
      runtime.execute(affectedCountPlan()),
    ]);
    await afterPendingWork();
    signatureRead.resolve({ kind: 'absent' });
    await first;
    await (await runtime.connection()).release();

    expect(readSignature).toHaveBeenCalledOnce();
    expect(acquireConnection).toHaveBeenCalledTimes(4);
  });

  it('reads nothing when verifyContractSignature is false', async () => {
    const { runtime, readSignature } = setup({ verifyContractSignature: false });

    await (await runtime.connection()).release();
    await withTransaction(runtime, (tx) => tx.execute(affectedCountPlan()));
    await (await runtime.rawConnection()).release();
    await runtime.execute(affectedCountPlan());

    expect(readSignature).not.toHaveBeenCalled();
  });

  describe('when the signature read fails', () => {
    const failure = new Error('simulated signature read failure');
    const acquiringCalls = [
      [
        'connection()',
        async (runtime: RawConnectionRuntime) => (await runtime.connection()).release(),
      ],
      [
        'a transaction',
        async (runtime: RawConnectionRuntime) => {
          await withTransaction(runtime, (tx) => tx.execute(affectedCountPlan()));
        },
      ],
      [
        "a subclass's raw connection",
        async (runtime: RawConnectionRuntime) => (await runtime.rawConnection()).release(),
      ],
    ] as const;

    it.each(acquiringCalls)(
      'warns, lets %s take its connection, and does not read the signature again',
      async (_, open) => {
        const readSignature = vi
          .fn<ReadSignature>()
          .mockRejectedValueOnce(failure)
          .mockResolvedValue({ kind: 'absent' });
        const { runtime, acquireConnection, log } = setup({ readSignature });

        await expect(open(runtime)).resolves.toBeUndefined();
        await (await runtime.connection()).release();

        expect(readSignature).toHaveBeenCalledOnce();
        expect(acquireConnection).toHaveBeenCalledTimes(2);
        expect(log.warn.mock.calls).toEqual([
          [
            {
              code: 'CONTRACT.SIGNATURE_READ_FAILED',
              scope: 'contract-signature-verification',
              expected: { storageHash: 'signature-before-connection', profileHash: 'testprofile' },
              actual: null,
              message: 'Contract signature could not be read from database',
              error: { message: 'simulated signature read failure' },
            },
          ],
        ]);
      },
    );

    it.each(acquiringCalls)('leaves nothing for close() to wait for after %s', async (_, open) => {
      const { runtime, driver } = setup({
        readSignature: vi.fn<ReadSignature>().mockRejectedValue(failure),
      });

      await open(runtime);

      await expect(runtime.close()).resolves.toBeUndefined();
      expect(driver.close).toHaveBeenCalledOnce();
    });

    describe('because the database cannot be reached', () => {
      const unreachable = new SqlConnectionError('connect ECONNREFUSED 127.0.0.1:5432');

      it.each(acquiringCalls)(
        'rejects %s with the driver error, takes no connection, and the next call reads again',
        async (_, open) => {
          const readSignature = vi
            .fn<ReadSignature>()
            .mockRejectedValueOnce(unreachable)
            .mockResolvedValue({ kind: 'absent' });
          const { runtime, acquireConnection, log } = setup({ readSignature });

          await expect(open(runtime)).rejects.toBe(unreachable);
          expect(acquireConnection).not.toHaveBeenCalled();

          await (await runtime.connection()).release();
          expect(readSignature).toHaveBeenCalledTimes(2);
          expect(acquireConnection).toHaveBeenCalledOnce();
          expect(log.warn.mock.calls).toEqual([
            [
              {
                code: 'CONTRACT.SIGNATURE_MISSING',
                scope: 'contract-signature-verification',
                expected: {
                  storageHash: 'signature-before-connection',
                  profileHash: 'testprofile',
                },
                actual: null,
                message: 'Contract signature not found in database',
              },
            ],
          ]);
        },
      );

      it.each(acquiringCalls)(
        'leaves nothing for close() to wait for after it rejects %s',
        async (_, open) => {
          const { runtime, driver } = setup({
            readSignature: vi.fn<ReadSignature>().mockRejectedValue(unreachable),
          });

          await expect(open(runtime)).rejects.toBe(unreachable);

          await expect(runtime.close()).resolves.toBeUndefined();
          expect(driver.close).toHaveBeenCalledOnce();
        },
      );
    });
  });
});
