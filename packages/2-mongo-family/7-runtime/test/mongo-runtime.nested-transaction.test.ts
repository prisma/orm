import type { MongoDriver, MongoTransaction } from '@internal/mongo-lowering';
import { DeleteOneWireCommand } from '@internal/mongo-wire';
import { structuredError } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import type { MongoMiddleware } from '../src/mongo-middleware';
import { createMongoRuntime } from '../src/mongo-runtime';
import type { MongoRuntimeTransactionContext } from '../src/mongo-transaction-context';
import {
  createMockAdapter,
  createMockDriver,
  createPlan,
  makeExecution,
} from './mongo-middleware-fixtures';

/** A driver transaction that keeps the first failure, as the real one does. */
function setUp(middleware: readonly MongoMiddleware[] = []) {
  const calls: string[] = [];
  let rolledBack: Error | undefined;
  const assertUsable = () => {
    if (rolledBack !== undefined) throw rolledBack;
  };
  const driverTransaction: MongoTransaction = {
    execute: async function* <Row>() {
      assertUsable();
      calls.push('execute');
      yield { deletedCount: 1 } as Row;
    },
    waitForStatements: async () => assertUsable(),
    commit: async () => {
      assertUsable();
      calls.push('commit');
    },
    rollback: async (failure) => {
      calls.push('rollback');
      rolledBack ??= structuredError('DRIVER.TRANSACTION_ROLLED_BACK', 'Rolled back.', {
        cause: failure?.error,
      });
    },
  };
  const driver: MongoDriver = {
    ...createMockDriver(),
    beginTransaction: async () => {
      calls.push('begin');
      return driverTransaction;
    },
  };
  const runtime = createMongoRuntime({
    ...makeExecution(createMockAdapter(), new DeleteOneWireCommand('users', {})),
    driver,
    middleware: [...middleware],
  });
  return { runtime, calls };
}

const write = (tx: MongoRuntimeTransactionContext) => tx.execute(createPlan());

describe('tx.transaction', () => {
  it('uses the driver transaction of the outer one, which alone commits', async () => {
    const { runtime, calls } = setUp();
    const result = await runtime.transaction(async (tx) => {
      await write(tx);
      return tx.transaction(async (inner) => {
        await write(inner);
        return inner.transaction(async () => 'result');
      });
    });
    expect(result).toBe('result');
    expect(calls).toEqual(['begin', 'execute', 'execute', 'commit']);
  });

  it('rolls back once the inner callback throws, and never commits', async () => {
    const { runtime, calls } = setUp();
    const reason = new Error('inner');
    await expect(
      runtime.transaction(async (tx) => {
        await expect(tx.transaction(() => Promise.reject(reason))).rejects.toBe(reason);
        expect(calls).toEqual(['begin', 'rollback']);
      }),
    ).rejects.toMatchObject({
      code: 'RUNTIME.TRANSACTION_COMMIT_FAILED',
      cause: { code: 'DRIVER.TRANSACTION_ROLLED_BACK', cause: reason },
    });
    expect(calls).not.toContain('commit');
  });

  it('never commits when a callback returns while an inner transaction is open', async () => {
    const { runtime, calls } = setUp();
    let inner: Promise<unknown> | undefined;
    const outcome = runtime.transaction(async (tx) => {
      inner = tx.transaction(async () => 1);
      inner.catch(() => undefined);
    });
    const suspended = {
      code: 'RUNTIME.TRANSACTION_SUSPENDED',
      message: expect.stringMatching(
        /^The callback returned while an inner transaction was still open/,
      ),
    };
    await expect(outcome).rejects.toMatchObject({
      code: 'RUNTIME.TRANSACTION_COMMIT_FAILED',
      cause: { code: 'DRIVER.TRANSACTION_ROLLED_BACK', cause: suspended },
    });
    await expect(inner).rejects.toMatchObject({ cause: suspended });
    expect(calls).toEqual(['begin', 'rollback']);
  });

  it('says that only the inner transaction has ended while the outer one is open', async () => {
    const { runtime } = setUp();
    let kept: MongoRuntimeTransactionContext | undefined;
    await runtime.transaction(async (tx) => {
      let rows: AsyncIterator<unknown> | undefined;
      await tx.transaction(async (inner) => {
        kept = inner;
        rows = inner.query(createPlan())[Symbol.asyncIterator]();
        await rows.next();
      });
      if (kept === undefined) throw new Error('The inner callback did not run');
      await expect(write(kept)).rejects.toMatchObject({
        code: 'RUNTIME.TRANSACTION_CLOSED',
        message: expect.stringMatching(/^This inner transaction has ended, .* was not sent/),
      });
      await expect(rows?.next()).rejects.toMatchObject({
        code: 'RUNTIME.TRANSACTION_CLOSED',
        message: expect.stringMatching(/^The inner transaction ended before .* may have been sent/),
      });
      await write(tx);
    });
    if (kept === undefined) throw new Error('The inner callback did not run');
    await expect(write(kept)).rejects.toMatchObject({
      message: expect.stringMatching(/after the transaction has ended/),
    });
  });

  it('suspends the outer context from the call on, also while a hook still runs', async () => {
    let finishHook = () => {};
    const hook = new Promise<void>((resolve) => {
      finishHook = resolve;
    });
    const { runtime, calls } = setUp([
      {
        name: 'slow',
        activityStarted: async ({ kind }, ctx) => {
          if (kind === 'transaction' && ctx.inTransaction()) await hook;
        },
      },
    ]);
    await runtime.transaction(async (tx) => {
      const inner = tx.transaction(async () => 1);
      await expect(write(tx)).rejects.toMatchObject({
        code: 'RUNTIME.TRANSACTION_SUSPENDED',
        fix: expect.stringContaining('use the context that this callback receives'),
      });
      finishHook();
      expect(await inner).toBe(1);
      expect(tx.invalidated).toBe(false);
    });
    expect(calls).toEqual(['begin', 'commit']);
  });

  it('keeps the transaction when activityStarted refuses an inner one', async () => {
    const refusal = new Error('refused');
    const { runtime, calls } = setUp([
      {
        name: 'refuser',
        activityStarted: async ({ kind }, ctx) => {
          if (kind === 'transaction' && ctx.inTransaction()) throw refusal;
        },
      },
    ]);
    await runtime.transaction(async (tx) => {
      await expect(tx.transaction(write)).rejects.toBe(refusal);
      await write(tx);
    });
    expect(calls).toEqual(['begin', 'execute', 'commit']);
  });

  it('keeps the transaction when activityEnded throws for an inner one that succeeded', async () => {
    const hookError = new Error('hook');
    const { runtime, calls } = setUp([
      {
        name: 'thrower',
        activityEnded: async ({ kind }, _result, ctx) => {
          if (kind === 'transaction' && ctx.inTransaction()) throw hookError;
        },
      },
    ]);
    await runtime.transaction(async (tx) => {
      await expect(tx.transaction(write)).rejects.toBe(hookError);
      await write(tx);
    });
    expect(calls).toEqual(['begin', 'execute', 'execute', 'commit']);
  });
});
