import type { MongoDriver, MongoTransaction } from '@internal/mongo-lowering';
import { DeleteOneWireCommand } from '@internal/mongo-wire';
import { structuredError } from '@internal/utils/structured-error';
import { describe, expect, it, vi } from 'vitest';
import type { MongoMiddleware } from '../src/mongo-middleware';
import { createMongoRuntime } from '../src/mongo-runtime';
import {
  createMockAdapter,
  createMockDriver,
  createPlan,
  makeExecution,
} from './mongo-middleware-fixtures';

function setUp(
  options: {
    readonly middleware?: MongoMiddleware;
    readonly commit?: () => Promise<void>;
    readonly answer?: Promise<void>;
  } = {},
) {
  const calls: string[] = [];
  const driverTransaction: MongoTransaction = {
    execute: async function* <Row>() {
      calls.push('execute');
      await options.answer;
      yield { deletedCount: 1 } as Row;
    },
    waitForStatements: async () => undefined,
    commit: async () => {
      calls.push('commit');
      await options.commit?.();
    },
    rollback: async () => {
      calls.push('rollback');
    },
  };
  const driver: MongoDriver = {
    ...createMockDriver(),
    beginTransaction: async () => {
      calls.push('begin');
      return driverTransaction;
    },
    close: async () => {
      calls.push('close');
    },
  };
  const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const runtime = createMongoRuntime({
    ...makeExecution(createMockAdapter(), new DeleteOneWireCommand('users', {})),
    driver,
    log,
    ...(options.middleware === undefined ? {} : { middleware: [options.middleware] }),
  });
  return { runtime, driver, calls, log };
}

describe('MongoRuntime.transaction', () => {
  it('commits, and resolves with the callback`s result', async () => {
    const { runtime, calls } = setUp();
    const stats = await runtime.transaction((tx) => tx.execute(createPlan()));
    expect(stats).toEqual({ affectedRows: 1 });
    expect(calls).toEqual(['begin', 'execute', 'commit']);
  });

  it('rolls back, and rejects with the callback`s error', async () => {
    const { runtime, calls } = setUp();
    const reason = new Error('stop');
    await expect(
      runtime.transaction(() => {
        throw reason;
      }),
    ).rejects.toBe(reason);
    expect(calls).toEqual(['begin', 'rollback']);
  });

  it.each([
    [
      'nothing was stored',
      structuredError('DRIVER.TRANSACTION_ROLLED_BACK', 'Rolled back.'),
      'Transaction commit failed: Rolled back.',
    ],
    [
      'the result is unknown',
      new Error('Connection lost.'),
      'Transaction commit failed: Connection lost. It is unknown whether the transaction was stored, so running it again can apply its changes twice. Check first whether its changes are in the database.',
    ],
    [
      'the driver threw something that is not an error',
      'gone',
      'Transaction commit failed: gone. It is unknown whether the transaction was stored, so running it again can apply its changes twice. Check first whether its changes are in the database.',
    ],
    [
      'the driver threw a value that has no text',
      Object.create(null),
      'Transaction commit failed: a value that has no text. It is unknown whether the transaction was stored, so running it again can apply its changes twice. Check first whether its changes are in the database.',
    ],
  ])('says when a commit failed and %s', async (_name, cause, message) => {
    const { runtime, calls } = setUp({ commit: () => Promise.reject(cause) });
    await expect(runtime.transaction(async () => 1)).rejects.toMatchObject({
      code: 'RUNTIME.TRANSACTION_COMMIT_FAILED',
      message,
      cause,
      details: { commitError: cause },
    });
    expect(calls).toEqual(['begin', 'commit']);
  });

  it('opens no driver transaction when a middleware refuses the start', async () => {
    const refusal = new Error('refused');
    const { runtime, calls } = setUp({
      middleware: { name: 'refuser', activityStarted: () => Promise.reject(refusal) },
    });
    await expect(runtime.transaction(async () => 1)).rejects.toBe(refusal);
    expect(calls).toEqual([]);
  });

  it('ends the activity when the driver cannot begin', async () => {
    const ended: string[] = [];
    const { runtime, driver } = setUp({
      middleware: {
        name: 'recorder',
        activityEnded: async (activity, { outcome }) => {
          ended.push(`${activity.kind} ${outcome}`);
        },
      },
    });
    const refusal = new Error('w=0');
    driver.beginTransaction = () => Promise.reject(refusal);

    await expect(runtime.transaction(async () => 1)).rejects.toBe(refusal);
    expect(ended).toEqual(['transaction failed']);
  });

  it('finalizes as committed after a caught activityEnded error of a statement', async () => {
    const finalized: string[] = [];
    const { runtime } = setUp({
      middleware: {
        name: 'thrower',
        activityEnded: async ({ kind }) => {
          if (kind === 'statement') throw new Error('hook');
        },
        activityFinalized: async ({ kind }, { outcome }) => {
          finalized.push(`${kind} ${outcome}`);
        },
      },
    });
    await runtime.transaction(async (tx) => {
      await expect(tx.execute(createPlan())).rejects.toThrow('hook');
    });
    expect(finalized).toEqual(['statement committed', 'transaction committed']);
  });

  it('logs an activityEnded error after a rollback, and keeps the callback`s error', async () => {
    const hookError = new Error('hook');
    const { runtime, log } = setUp({
      middleware: { name: 'thrower', activityEnded: () => Promise.reject(hookError) },
    });
    await expect(runtime.transaction(() => Promise.reject(new Error('stop')))).rejects.toThrow(
      'stop',
    );
    expect(log.error).toHaveBeenCalledWith({
      event: 'middleware.activityEnded.error',
      error: hookError,
    });
  });

  it('rejects with an activityEnded error after a commit, although the transaction is stored', async () => {
    const hookError = new Error('hook');
    const { runtime, calls } = setUp({
      middleware: {
        name: 'thrower',
        activityEnded: async (activity) => {
          if (activity.kind === 'transaction') throw hookError;
        },
      },
    });
    await expect(runtime.transaction((tx) => tx.execute(createPlan()))).rejects.toBe(hookError);
    expect(calls).toEqual(['begin', 'execute', 'commit']);
  });

  it('refuses the rows, and gives the statistics, of a write that was answered after the end', async () => {
    let answerNow = () => {};
    const answer = new Promise<void>((resolve) => {
      answerNow = resolve;
    });
    const { runtime, calls } = setUp({ answer });
    const { results } = await runtime.transaction(async (tx) => {
      const results = Promise.allSettled([
        tx.query(createPlan()).toArray(),
        tx.execute(createPlan()),
      ]);
      await vi.waitFor(() => expect(calls).toEqual(['begin', 'execute', 'execute']));
      return { results };
    });
    answerNow();

    expect(await results).toMatchObject([
      {
        status: 'rejected',
        reason: {
          code: 'RUNTIME.TRANSACTION_CLOSED',
          message: expect.stringContaining('The statement may have been sent'),
        },
      },
      { status: 'fulfilled', value: { affectedRows: 1 } },
    ]);
  });

  it('refuses a statement whose middleware is still running when the callback returns', async () => {
    let finishHook = () => {};
    const hookFinished = new Promise<void>((resolve) => {
      finishHook = resolve;
    });
    let reportStart = () => {};
    const hookStarted = new Promise<void>((resolve) => {
      reportStart = resolve;
    });
    const { runtime, calls } = setUp({
      middleware: {
        name: 'slow',
        beforeEncode: () => {
          reportStart();
          return hookFinished;
        },
      },
    });
    let statement: Promise<unknown> | undefined;
    await runtime.transaction(async (tx) => {
      statement = tx.execute(createPlan());
      statement.catch(() => undefined);
      await hookStarted;
    });
    finishHook();

    await expect(statement).rejects.toMatchObject({ code: 'RUNTIME.TRANSACTION_CLOSED' });
    expect(calls).toEqual(['begin', 'commit']);
  });
});

describe('closing with a transaction open', () => {
  it('waits also when the transaction`s activityStarted hook starts the close', async () => {
    const closes: Promise<void>[] = [];
    const { runtime, calls } = setUp({
      middleware: {
        name: 'closer',
        activityStarted: async ({ kind }) => {
          if (kind === 'transaction') closes.push(runtime.close());
        },
      },
    });

    await runtime.transaction((tx) => tx.execute(createPlan()));
    await Promise.all(closes);

    expect(calls).toEqual(['begin', 'execute', 'commit', 'close']);
  });

  it('waits for the transaction, says so, and closes the driver once', async () => {
    const { runtime, calls, log } = setUp();
    let closing: Promise<unknown> | undefined;
    await runtime.transaction(async (tx) => {
      closing = Promise.all([runtime.close(), runtime.close()]);
      await tx.execute(createPlan());
    });
    await closing;

    expect(calls).toEqual(['begin', 'execute', 'commit', 'close']);
    expect(log.warn).toHaveBeenCalledExactlyOnceWith({
      event: 'runtime.close.waiting-for-activities',
      openActivities: 0,
      openTransactions: 1,
    });
    await expect(runtime.transaction(async () => 1)).rejects.toMatchObject({
      code: 'DRIVER.NOT_CONNECTED',
    });
  });
});
