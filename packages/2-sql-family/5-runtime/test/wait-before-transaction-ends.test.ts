import { describe, expect, it, vi } from 'vitest';
import { type TransactionContext, withTransaction } from '../src/sql-runtime';
import { deferred } from './closed-runtime-stub';
import { createSetup, names, rawPlan, trace } from './transaction-activity-fixtures';

/** A runtime whose middleware holds `insert first` until `answerFirst` is called, and any other insert for ever. */
function setupHolding() {
  const first = deferred();
  const setup = createSetup({
    middleware: [
      {
        name: 'held-encoding',
        familyId: 'sql',
        async beforeEncode(plan) {
          if (plan.sql === 'insert first') await first.promise;
          else if (plan.sql.startsWith('insert')) await new Promise(() => {});
        },
      },
    ],
  });
  return { ...setup, answerFirst: first.resolve };
}

const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'done',
    (error: { code?: string }) => error.code,
  );

describe('BEGIN on a held connection where a statement is unanswered', () => {
  it('waits for the statements sent before transaction(), and for no later one', async () => {
    const { runtime, events, answerFirst } = setupHolding();
    const connection = await runtime.connection();
    const written = connection.execute(rawPlan('insert first'));
    const beginning = connection.transaction();
    void connection.execute(rawPlan('insert later'));

    answerFirst();
    await written;
    await (await beginning).rollback();

    expect(names(events)).toEqual(expect.arrayContaining(['begin', 'rollback']));
  });

  it.each(['release', 'destroy'] as const)(
    'stops waiting when the connection is given up with %s(), and sends no BEGIN',
    async (giveUp) => {
      const { runtime, events } = setupHolding();
      const connection = await runtime.connection();
      void connection.execute(rawPlan('insert unanswered'));
      const beginning = connection.transaction().catch((error: unknown) => error);

      await connection[giveUp]();

      const error = await beginning;
      expect(error).toMatchObject({
        code: 'DRIVER.NOT_CONNECTED',
        nextActions: [
          {
            kind: 'user-choice',
            label:
              'Await transaction(), and commit or roll back the transaction, before you release the connection.',
          },
        ],
      });
      expect(error).not.toHaveProperty('cause');
      expect(names(events)).not.toContain('begin');
      expect(names(events)).toContain('destroy');
    },
  );
});

describe('release() of a held connection', () => {
  it('destroys it while BEGIN is on its way, so that nobody else gets it with a transaction open', async () => {
    const { runtime, events, driver } = createSetup();
    const begun = deferred();
    const driverConnection = await driver.acquireConnection();
    const beginTransaction = vi.mocked(driverConnection.beginTransaction);
    const begin = beginTransaction.getMockImplementation();
    beginTransaction.mockImplementation(async (options) => {
      await begun.promise;
      if (begin === undefined) throw new Error('no stub');
      return begin(options);
    });
    const connection = await runtime.connection();
    const beginning = codeOf(connection.transaction());
    await vi.waitFor(() => expect(beginTransaction).toHaveBeenCalled());

    const released = connection.release();
    begun.resolve();
    await released;

    expect(await beginning).toBe('DRIVER.NOT_CONNECTED');
    expect(names(events)).toContain('destroy');
    expect(names(events)).not.toContain('release');
  });

  it('gives the pending transaction() the same error when the driver fails BEGIN because of it', async () => {
    const { runtime, driver } = createSetup();
    const terminated = deferred();
    const failure = new Error('Connection terminated');
    const beginTransaction = vi.mocked((await driver.acquireConnection()).beginTransaction);
    beginTransaction.mockImplementation(async () => {
      await terminated.promise;
      throw failure;
    });
    const connection = await runtime.connection();
    const beginning = connection.transaction().catch((error: unknown) => error);
    await vi.waitFor(() => expect(beginTransaction).toHaveBeenCalled());

    await connection.release();
    terminated.resolve();

    expect(await beginning).toMatchObject({ code: 'DRIVER.NOT_CONNECTED', cause: failure });
  });

  it('destroys it while a transaction is open on it', async () => {
    const { runtime, events } = createSetup();
    const connection = await runtime.connection();
    await connection.transaction();

    await connection.release();

    expect(trace(events)).toBe('begin, destroy');
  });

  it('returns it after its transaction has ended', async () => {
    const { runtime, events } = createSetup();
    const connection = await runtime.connection();
    await (await connection.transaction()).commit();

    await connection.release();

    expect(trace(events)).toBe('begin, commit, release');
  });
});

describe('a nested transaction that waits for a statement which is never answered', () => {
  it('rejects when the connection is destroyed', async () => {
    const { runtime, events } = setupHolding();
    const connection = await runtime.connection();
    const transaction = await connection.transaction();
    void transaction.execute(rawPlan('insert unanswered'));
    const opening = codeOf(transaction.transaction());

    await connection.destroy();

    expect(await opening).toBe('RUNTIME.TRANSACTION_CLOSED');
    expect(trace(events)).not.toContain('SAVEPOINT');
  });

  it('rejects when the callback of its transaction throws', async () => {
    const { runtime, events } = setupHolding();
    let opening: Promise<string | undefined> | undefined;

    await expect(
      withTransaction(runtime, async (tx: TransactionContext) => {
        void tx.execute(rawPlan('insert unanswered')).catch(() => {});
        opening = codeOf(tx.transaction(async () => {}));
        throw new Error('callback failed');
      }),
    ).rejects.toMatchObject({ code: 'RUNTIME.TRANSACTION_ROLLBACK_FAILED' });

    expect(await opening).toBe('RUNTIME.TRANSACTION_CLOSED');
    expect(trace(events)).not.toContain('SAVEPOINT');
  });
});
