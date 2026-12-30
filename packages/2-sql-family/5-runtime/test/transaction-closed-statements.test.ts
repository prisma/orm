import { AsyncIterableResult } from '@internal/framework-components/runtime';
import { RawQueryAst, type SqlDriver } from '@internal/sql-relational-core/ast';
import type { AffectedCount } from '@internal/sql-relational-core/expression';
import { planFromAst, type SqlQueryPlan } from '@internal/sql-relational-core/plan';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startActivityOn } from '../src/activity-handle';
import type { SqlMiddleware } from '../src/middleware/sql-middleware';
import { TransactionRows } from '../src/rows-on-first-read';
import { type TransactionContext, withTransaction } from '../src/sql-runtime';
import { testCall } from './client-activity-kinds';
import { deferred } from './closed-runtime-stub';
import {
  createSetup,
  type DriverFailures,
  names,
  rawPlan,
  type Setup,
  testContract,
} from './transaction-activity-fixtures';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function settled(promise: PromiseLike<unknown>): Promise<unknown> {
  return Promise.resolve(promise).then(
    () => 'sent',
    (error: unknown) => error,
  );
}

function sentSql(driver: SqlDriver): string[] {
  return [
    ...vi.mocked(driver.execute).mock.calls.map(([request]) => request.sql),
    ...vi.mocked(driver.query).mock.calls.map(([request]) => request.sql),
  ];
}

function holdInMiddleware(sql: string) {
  const entered = deferred();
  const resume = deferred();
  const middleware: SqlMiddleware = {
    name: 'held-encoding',
    familyId: 'sql',
    async beforeEncode(plan) {
      if (!plan.sql.includes(sql)) return;
      entered.resolve();
      await resume.promise;
    },
  };
  return { middleware, entered, resume };
}

async function holdRollback(setup: Setup) {
  const called = deferred();
  const resume = deferred();
  const connection = await setup.driver.acquireConnection();
  const begin = vi.mocked(connection.beginTransaction).getMockImplementation();
  if (begin === undefined) throw new Error('Missing BEGIN fixture');
  vi.mocked(connection.beginTransaction).mockImplementation(async (options) => {
    const transaction = await begin(options);
    vi.mocked(transaction.rollback).mockImplementation(async () => {
      called.resolve();
      await resume.promise;
    });
    return transaction;
  });
  return { called, resume };
}

const transactionClosed = { code: 'RUNTIME.TRANSACTION_CLOSED' };

describe('withTransaction when the callback throws', () => {
  it('refuses a statement started while the ROLLBACK is pending', async () => {
    const setup = createSetup();
    const rollback = await holdRollback(setup);
    const failure = new Error('callback failed');
    let transaction: TransactionContext | undefined;

    const run = settled(
      withTransaction(setup.runtime, async (tx) => {
        transaction = tx;
        throw failure;
      }),
    );
    await rollback.called.promise;
    const late = settled(transaction?.execute(rawPlan('insert late')) ?? Promise.resolve());
    rollback.resume.resolve();

    expect(await run).toBe(failure);
    expect(await late).toMatchObject(transactionClosed);
    expect(sentSql(setup.driver)).not.toContain('insert late');
  });

  it('refuses a statement still in middleware when the callback throws', async () => {
    const held = holdInMiddleware('insert held');
    const setup = createSetup({ middleware: [held.middleware] });
    const failure = new Error('callback failed');
    let pending: Promise<unknown> = Promise.resolve();

    const run = settled(
      withTransaction(setup.runtime, async (tx) => {
        pending = settled(tx.execute(rawPlan('insert held')));
        await held.entered.promise;
        throw failure;
      }),
    );
    expect(await run).toBe(failure);
    held.resume.resolve();

    expect(await pending).toMatchObject(transactionClosed);
    expect(sentSql(setup.driver)).not.toContain('insert held');
    expect(names(setup.events)).toContain('rollback');
  });

  it('keeps TRANSACTION_CLOSED when closing the source stream also fails', async () => {
    const setup = createSetup();
    let index = 0;
    vi.mocked(setup.driver.query).mockImplementation(() => ({
      [Symbol.asyncIterator]: () => ({
        next: async () =>
          index < 2 ? { done: false, value: { id: ++index } } : { done: true, value: undefined },
        return: async () => {
          throw new Error('close failed');
        },
      }),
    }));
    const failure = new Error('callback failed');
    let reader: AsyncIterator<unknown> | undefined;

    const run = settled(
      withTransaction(setup.runtime, async (tx) => {
        reader = tx.query(rawPlan('select id from t'))[Symbol.asyncIterator]();
        await reader.next();
        throw failure;
      }),
    );

    expect(await run).toBe(failure);
    expect(await settled(reader?.next() ?? Promise.resolve())).toMatchObject(transactionClosed);
    expect(index).toBe(1);
  });

  it('does not hand over a row that arrives after the transaction closed, nor read past it', async () => {
    const setup = createSetup();
    const secondRow = deferred();
    let reads = 0;
    vi.mocked(setup.driver.query).mockImplementation(() => ({
      [Symbol.asyncIterator]: () => ({
        next: async () => {
          reads += 1;
          if (reads === 2) await secondRow.promise;
          return { done: false, value: { id: reads } };
        },
      }),
    }));
    const failure = new Error('callback failed');
    let pending: Promise<unknown> = Promise.resolve();

    const run = settled(
      withTransaction(setup.runtime, async (tx) => {
        const reader = tx.query(rawPlan('select id from t'))[Symbol.asyncIterator]();
        await reader.next();
        pending = settled(reader.next());
        throw failure;
      }),
    );

    expect(await run).toBe(failure);
    secondRow.resolve();
    expect(await pending).toMatchObject(transactionClosed);
    expect(reads).toBe(2);
  });
});

describe('two overlapping reads of rows in a transaction', () => {
  it('ask for no second row when the transaction closes once the first was handed over', async () => {
    let asked = 0;
    let checks = 0;
    const numbers = async function* () {
      while (true) yield ++asked;
    };
    // Checked before the rows and when row 1 arrives, and closed from then on.
    const rows = new TransactionRows(
      () => ++checks > 2,
      () => new AsyncIterableResult(numbers()),
    );

    const [first, second] = await Promise.all([rows.next(), settled(rows.next())]);

    expect(first).toEqual({ done: false, value: 1 });
    expect(second).toMatchObject(transactionClosed);
    expect(asked).toBe(1);
    expect(await rows.next()).toEqual({ done: true, value: undefined });
  });
});

describe('withTransaction when the callback returns', () => {
  it('refuses a statement still in middleware when the COMMIT is sent', async () => {
    const held = holdInMiddleware('insert held');
    const setup = createSetup({ middleware: [held.middleware] });
    let pending: Promise<unknown> = Promise.resolve();

    const run = withTransaction(setup.runtime, async (tx) => {
      pending = settled(tx.execute(rawPlan('insert held')));
      await held.entered.promise;
      return 42;
    });
    await expect(run).resolves.toBe(42);
    held.resume.resolve();

    expect(await pending).toMatchObject({
      ...transactionClosed,
      message: expect.stringContaining('This operation was not sent to the database.'),
      why: expect.stringContaining('had already ended'),
      nextActions: [
        { kind: 'edit-file', label: expect.stringContaining('commit() or rollback()') },
        { kind: 'user-choice', label: expect.stringContaining('run the whole transaction again') },
        { kind: 'edit-file', label: expect.stringContaining('Remove the second call') },
      ],
    });
    expect(sentSql(setup.driver)).not.toContain('insert held');
  });

  it('says that a statement may have been sent when its row arrives after the COMMIT', async () => {
    const setup = createSetup();
    const asked = deferred();
    const row = deferred();
    vi.mocked(setup.driver.query).mockImplementation(async function* () {
      asked.resolve();
      await row.promise;
      yield { id: 1 } as never;
    });
    let pending: Promise<unknown> = Promise.resolve();

    await withTransaction(setup.runtime, async (tx) => {
      pending = settled(tx.query(rawPlan('insert returning id')).toArray());
      await asked.promise;
    });
    row.resolve();

    expect(await pending).toMatchObject({
      ...transactionClosed,
      message: expect.stringContaining(
        'The statement may have been sent, so check whether its changes are stored.',
      ),
      why: expect.stringContaining('still being read'),
      nextActions: [
        { kind: 'user-choice', label: expect.stringContaining('check whether its changes') },
        { kind: 'edit-file', label: expect.stringContaining('commit() or rollback()') },
      ],
    });
  });
});

describe('a transaction from connection.transaction()', () => {
  it.each(['commit', 'rollback'] as const)(
    'refuses a statement sent after %s() is called',
    async (end) => {
      const setup = createSetup();
      const connection = await setup.runtime.connection();
      const transaction = await connection.transaction();
      await transaction[end]();

      await expect(transaction.execute(rawPlan('update late'))).rejects.toMatchObject({
        code: 'RUNTIME.ACTIVITY_NOT_ACCEPTING_CHILDREN',
      });
      await expect(transaction.query(rawPlan('select late')).toArray()).rejects.toMatchObject({
        code: 'RUNTIME.ACTIVITY_NOT_ACCEPTING_CHILDREN',
      });
      expect(sentSql(setup.driver)).toEqual([]);
      await connection.release();
    },
  );

  it.each(['commit', 'rollback'] as const)(
    'refuses a statement sent on its connection and still in middleware when %s() is called',
    async (end) => {
      const held = holdInMiddleware('update held');
      const setup = createSetup({ middleware: [held.middleware] });
      const connection = await setup.runtime.connection();
      const transaction = await connection.transaction();
      const pending = settled(connection.execute(rawPlan('update held')));
      await held.entered.promise;

      await transaction[end]();
      held.resume.resolve();

      expect(await pending).toMatchObject(transactionClosed);
      expect(sentSql(setup.driver)).toEqual([]);
      await connection.release();
    },
  );

  it.each(['commit', 'rollback'] as const)(
    'refuses a statement still in middleware when %s() is called',
    async (end) => {
      const held = holdInMiddleware('update held');
      const setup = createSetup({ middleware: [held.middleware] });
      const connection = await setup.runtime.connection();
      const transaction = await connection.transaction();
      const pending = settled(transaction.execute(rawPlan('update held')));
      await held.entered.promise;

      await transaction[end]();
      held.resume.resolve();

      expect(await pending).toMatchObject(transactionClosed);
      expect(sentSql(setup.driver)).toEqual([]);
      await connection.release();
    },
  );
});

describe('a statement on a raw transaction, still in middleware when the transaction ends', () => {
  const ends = ['commit', 'rollback'] as const;

  it.each(ends)(
    'refuses one sent through an activity handle on the transaction at %s()',
    async (end) => {
      const held = holdInMiddleware('update held');
      const setup = createSetup({ middleware: [held.middleware] });
      const connection = await setup.runtime.connection();
      const transaction = await connection.transaction();
      const call = await startActivityOn(transaction, testCall);
      const pending = settled(call.execute(rawPlan('update held')));
      await held.entered.promise;

      await transaction[end]();
      held.resume.resolve();

      expect(await pending).toMatchObject(transactionClosed);
      expect(sentSql(setup.driver)).toEqual([]);
      await connection.release();
    },
  );

  it.each(ends)(
    'refuses one sent through an activity handle on its connection at %s()',
    async (end) => {
      const held = holdInMiddleware('update held');
      const setup = createSetup({ middleware: [held.middleware] });
      const connection = await setup.runtime.connection();
      const transaction = await connection.transaction();
      const call = await startActivityOn(connection, testCall);
      const pending = settled(call.execute(rawPlan('update held')));
      await held.entered.promise;

      await transaction[end]();
      held.resume.resolve();

      expect(await pending).toMatchObject(transactionClosed);
      expect(sentSql(setup.driver)).toEqual([]);
      await connection.release();
    },
  );

  it.each(ends)('refuses a query() stream at %s()', async (end) => {
    const held = holdInMiddleware('select held');
    const setup = createSetup({ middleware: [held.middleware] });
    const connection = await setup.runtime.connection();
    const transaction = await connection.transaction();
    const pending = settled(transaction.query(rawPlan('select held')).toArray());
    await held.entered.promise;

    await transaction[end]();
    held.resume.resolve();

    expect(await pending).toMatchObject(transactionClosed);
    expect(sentSql(setup.driver)).toEqual([]);
    await connection.release();
  });

  it.each(ends)('refuses a prepared statement at %s()', async (end) => {
    const held = holdInMiddleware('update prepared');
    const setup = createSetup({ middleware: [held.middleware] });
    const update: SqlQueryPlan<AffectedCount> = planFromAst(
      RawQueryAst.affectedCount(['update prepared']),
      testContract,
    );
    const prepared = await setup.runtime.prepare({}, () => update);
    const connection = await setup.runtime.connection();
    const transaction = await connection.transaction();
    const pending = settled(prepared.execute(transaction, {}));
    await held.entered.promise;

    await transaction[end]();
    held.resume.resolve();

    expect(await pending).toMatchObject(transactionClosed);
    expect(sentSql(setup.driver)).toEqual([]);
    await connection.release();
  });
});

describe('a statement on a savepoint, still in middleware when the savepoint or its transaction ends', () => {
  async function beginHeld(setupOptions: { failures?: DriverFailures } = {}, timeout?: number) {
    const held = holdInMiddleware('update held');
    const setup = createSetup({ ...setupOptions, middleware: [held.middleware] });
    const connection = await setup.runtime.connection();
    const transaction = await connection.transaction(timeout === undefined ? {} : { timeout });
    const savepoint = await transaction.transaction();
    const pending = settled(savepoint.execute(rawPlan('update held')));
    await held.entered.promise;
    return { held, setup, connection, transaction, savepoint, pending };
  }

  it.each(['commit', 'rollback'] as const)(
    'refuses it at the savepoint %s() and leaves the transaction usable',
    async (end) => {
      const { held, setup, connection, transaction, savepoint, pending } = await beginHeld();

      await savepoint[end]();
      held.resume.resolve();

      expect(await pending).toMatchObject(transactionClosed);
      await transaction.execute(rawPlan('update after'));
      await transaction.commit();
      expect(sentSql(setup.driver)).toEqual(['update after']);
      await connection.release();
    },
  );

  it.each(['commit', 'rollback'] as const)(
    'refuses it while the database has not answered the savepoint %s(), and commits the transaction without it',
    async (end) => {
      const answered = deferred();
      const { held, setup, connection, transaction, savepoint, pending } = await beginHeld({
        failures: { savepointEndHeldUntil: answered.promise },
      });

      const ending = savepoint[end]();
      held.resume.resolve();
      expect(await pending).toMatchObject(transactionClosed);
      await expect(savepoint.execute(rawPlan('update late'))).rejects.toMatchObject(
        transactionClosed,
      );
      await expect(savepoint.transaction()).rejects.toMatchObject(transactionClosed);
      answered.resolve();
      await ending;
      await transaction.commit();

      expect(sentSql(setup.driver)).toEqual([]);
      await connection.release();
    },
  );

  it('refuses it when the savepoint rollback fails and closes the transaction', async () => {
    const { held, setup, connection, savepoint, pending } = await beginHeld({
      failures: { rollbackToSavepoint: new Error('rollback to failed') },
    });

    await expect(savepoint.rollback()).rejects.toThrow('rollback to failed');
    held.resume.resolve();

    expect(await pending).toMatchObject(transactionClosed);
    expect(sentSql(setup.driver)).toEqual([]);
    await connection.destroy();
  });

  it('refuses it when the transaction times out and rolls back', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const { held, setup, connection, transaction, pending } = await beginHeld({}, 10);

    await vi.advanceTimersByTimeAsync(10);
    await transaction.rollback();
    held.resume.resolve();

    expect(await pending).toMatchObject({ code: 'RUNTIME.TRANSACTION_TIMEOUT' });
    expect(sentSql(setup.driver)).toEqual([]);
    await connection.destroy();
  });
});
