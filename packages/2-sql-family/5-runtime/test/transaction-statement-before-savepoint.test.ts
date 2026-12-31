import { InsertAst, RawQueryAst, TableSource } from '@internal/sql-relational-core/ast';
import { describe, expect, it, vi } from 'vitest';
import { startActivityOn } from '../src/activity-handle';
import type { SqlMiddleware } from '../src/middleware/sql-middleware';
import { withTransaction } from '../src/sql-runtime';
import { deferred } from './closed-runtime-stub';
import { createSetup, type DriverFailures, rawPlan, trace } from './transaction-activity-fixtures';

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

type Transaction = Parameters<Parameters<typeof withTransaction>[1]>[0];

const failure = new Error('undo');
const turns = async (count: number) => {
  for (let turn = 0; turn < count; turn++) await undefined;
};

async function begin() {
  const held = holdInMiddleware('insert outer');
  const setup = createSetup({ middleware: [held.middleware] });
  const driverConnection = await setup.driver.acquireConnection();
  const driverTransaction = await driverConnection.beginTransaction();
  vi.mocked(driverTransaction.execute).mockImplementation(async ({ sql }) => {
    setup.events.push({ name: sql });
    return { affectedRows: 1 };
  });
  vi.mocked(driverTransaction.query).mockImplementation(async function* ({ sql }) {
    setup.events.push({ name: sql });
    yield { id: 1 };
  });
  const connection = await setup.runtime.connection();
  const transaction = await connection.transaction();
  return { ...setup, held, connection, transaction };
}

describe('a statement still being prepared when a savepoint opens above it', () => {
  it('is sent before the SAVEPOINT, so that the savepoint rollback does not undo it', async () => {
    const { held, events, transaction } = await begin();
    const written = transaction.execute(rawPlan('insert outer'));
    await held.entered.promise;

    const opening = transaction.transaction();
    await turns(100);
    held.resume.resolve();
    const savepoint = await opening;
    expect(await written).toEqual({ affectedRows: 1 });
    await savepoint.rollback();
    await transaction.commit();

    expect(trace(events)).toMatch(
      /insert outer, SAVEPOINT sp_1, ROLLBACK TO SAVEPOINT sp_1, commit$/,
    );
  });

  it('is sent before the SAVEPOINT when it returns rows', async () => {
    const { held, events, transaction } = await begin();
    const reading = transaction.query(rawPlan('insert outer')).toArray();
    await held.entered.promise;

    const opening = transaction.transaction();
    await turns(100);
    held.resume.resolve();
    await (await opening).rollback();
    expect(await reading).toEqual([{ id: 1 }]);
    await transaction.commit();

    expect(trace(events)).toMatch(
      /insert outer, SAVEPOINT sp_1, ROLLBACK TO SAVEPOINT sp_1, commit$/,
    );
  });

  it('is sent before a second SAVEPOINT when it was sent on the first', async () => {
    const { held, events, transaction } = await begin();
    const first = await transaction.transaction();
    const written = first.execute(rawPlan('insert outer'));
    await held.entered.promise;

    const opening = first.transaction();
    await turns(100);
    held.resume.resolve();
    await (await opening).rollback();
    await written;
    await first.commit();
    await transaction.commit();

    expect(trace(events)).toMatch(
      /SAVEPOINT sp_1, insert outer, insert outer, SAVEPOINT sp_2, ROLLBACK TO SAVEPOINT sp_2, RELEASE SAVEPOINT sp_1, commit$/,
    );
  });

  it('is sent before a savepoint that commits, in calls sent together', async () => {
    const { held, events, transaction } = await begin();
    const written = transaction.execute(rawPlan('insert outer'));
    const opening = transaction.transaction();
    await turns(100);
    held.resume.resolve();
    await written;
    await (await opening).commit();
    await transaction.commit();

    expect(trace(events)).toMatch(/insert outer, SAVEPOINT sp_1, RELEASE SAVEPOINT sp_1, commit$/);
  });

  it('does not hold up the transaction timeout', async () => {
    const setup = createSetup();
    const answer = deferred();
    const driverConnection = await setup.driver.acquireConnection();
    const driverTransaction = await driverConnection.beginTransaction();
    vi.mocked(driverTransaction.execute).mockImplementation(async () => {
      await answer.promise;
      return { affectedRows: 1 };
    });
    const connection = await setup.runtime.connection();
    const transaction = await connection.transaction({ timeout: 20 });
    const written = transaction.execute(rawPlan('insert outer'));

    await expect(transaction.transaction()).rejects.toMatchObject({
      code: 'RUNTIME.TRANSACTION_TIMEOUT',
    });
    answer.resolve();
    await written;
    expect(trace(setup.events)).not.toContain('SAVEPOINT');
  });

  it.each(['with', 'without'] as const)(
    'sends no SAVEPOINT when the timeout passed before it was due, %s an unanswered statement',
    async (statement) => {
      const held = holdInMiddleware('insert outer');
      const slowStart = deferred();
      const setup = createSetup({
        middleware: [
          held.middleware,
          {
            name: 'slow-start',
            familyId: 'sql',
            async activityStarted(activity, ctx) {
              if (activity.kind === 'transaction' && ctx.inTransaction()) await slowStart.promise;
            },
          },
        ],
      });
      const connection = await setup.runtime.connection();
      const transaction = await connection.transaction({ timeout: 20 });
      const written =
        statement === 'with'
          ? Promise.allSettled([transaction.execute(rawPlan('insert outer'))])
          : undefined;
      const opening = transaction.transaction();
      transaction.signal.addEventListener('abort', () => slowStart.resolve());

      await expect(opening).rejects.toMatchObject({ code: 'RUNTIME.TRANSACTION_TIMEOUT' });
      held.resume.resolve();
      await written;
      expect(trace(setup.events)).not.toContain('SAVEPOINT');
    },
  );

  it('lets the savepoint open when it fails before it is sent', async () => {
    const setup = createSetup({
      middleware: [
        {
          name: 'refuses',
          familyId: 'sql',
          async beforeEncode(plan) {
            if (plan.sql !== 'insert outer') return;
            await turns(50);
            throw failure;
          },
        },
      ],
    });
    const connection = await setup.runtime.connection();
    const transaction = await connection.transaction();

    const [written, savepoint] = await Promise.allSettled([
      transaction.execute(rawPlan('insert outer')),
      transaction.transaction(),
    ]);

    expect(written).toEqual({ status: 'rejected', reason: failure });
    expect(savepoint.status).toBe('fulfilled');
  });

  it('opens a savepoint inside a loop over rows of the transaction, with more rows to come', async () => {
    const { runtime, events } = createSetup();
    const connection = await runtime.connection();
    const transaction = await connection.transaction();

    const rows: unknown[] = [];
    for await (const row of transaction.query(rawPlan('select outer'))) {
      const savepoint = await transaction.transaction();
      await savepoint.commit();
      rows.push(row);
    }
    await transaction.commit();

    expect(rows).toEqual([{ id: 1 }, { id: 2 }]);
    expect(trace(events)).toBe(
      'begin, SAVEPOINT sp_1, RELEASE SAVEPOINT sp_1, SAVEPOINT sp_2, RELEASE SAVEPOINT sp_2, commit',
    );
  });
});

describe('a statement that a slow hook still keeps from the driver when a transaction begins', () => {
  const nextTurns = async () => {
    for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve));
  };

  /** A held connection whose driver records what it is sent. */
  async function hold(failures: DriverFailures = {}, ...others: SqlMiddleware[]) {
    const held = holdInMiddleware('insert outer');
    const setup = createSetup({ middleware: [held.middleware, ...others], failures });
    const driverConnection = await setup.driver.acquireConnection();
    const driverTransaction = await driverConnection.beginTransaction();
    for (const queryable of [driverConnection, driverTransaction]) {
      vi.mocked(queryable.execute).mockImplementation(async ({ sql }) => {
        setup.events.push({ name: `${sql} sent` });
        return { affectedRows: 1 };
      });
      vi.mocked(queryable.query).mockImplementation(async function* ({ sql }) {
        setup.events.push({ name: `${sql} sent` });
        yield { id: 1 };
      });
    }
    return { ...setup, held, connection: await setup.runtime.connection() };
  }

  /** A transaction callback that lets the held hook return, and then throws, so that the transaction rolls back. */
  const resumeThenFail = (held: { readonly resume: { resolve(): void } }) => async () => {
    await nextTurns();
    held.resume.resolve();
    await nextTurns();
    throw failure;
  };

  it('is sent after a nested transaction with a callback, whose rollback does not undo it', async () => {
    const { held, events, runtime } = await hold();
    await withTransaction(runtime, async (tx) => {
      const written = tx.execute(rawPlan('insert outer'));
      await held.entered.promise;
      await expect(tx.transaction(resumeThenFail(held))).rejects.toBe(failure);
      await written;
    });
    expect(trace(events)).toMatch(
      /SAVEPOINT sp_1, ROLLBACK TO SAVEPOINT sp_1, insert outer sent, commit, release$/,
    );
  });

  it.each([
    {
      call: 'execute()',
      write: async (tx: Transaction, signal: AbortSignal) =>
        tx.execute(rawPlan('insert outer'), { signal }),
    },
    {
      call: 'query()',
      write: async (tx: Transaction, signal: AbortSignal) =>
        tx.query(rawPlan('insert outer'), { signal }).toArray(),
    },
  ])('is not sent when its caller aborts $call while it is held back', async ({ write }) => {
    const { held, events, runtime } = await hold();
    const controller = new AbortController();
    await withTransaction(runtime, async (tx) => {
      const written = write(tx, controller.signal);
      const outcome = expect(written).rejects.toMatchObject({ code: 'RUNTIME.ABORTED' });
      await held.entered.promise;
      await tx.transaction(async () => {
        await nextTurns();
        held.resume.resolve();
        await nextTurns();
        controller.abort();
        await outcome;
      });
    });
    expect(trace(events)).not.toContain('insert outer sent');
    expect(trace(events)).toMatch(/SAVEPOINT sp_1, RELEASE SAVEPOINT sp_1, commit, release$/);
  });

  it.each([
    ['insert', InsertAst.into(TableSource.named('users')).withRows([{}]), ['users']],
    ['raw-query', RawQueryAst.affectedCount(["insert outer values ('secret')"]), []],
  ])(
    'is described in a warning after five seconds, without its SQL: %s',
    async (statementKind, ast, tables) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
        const held = holdInMiddleware('insert outer');
        const ids: string[] = [];
        const recordIds: SqlMiddleware = {
          name: 'ids',
          familyId: 'sql',
          async activityStarted({ kind, id }) {
            if (kind === 'statement') ids.push(id);
          },
        };
        const { runtime } = createSetup({ middleware: [recordIds, held.middleware], log });
        await withTransaction(runtime, async (tx) => {
          const written = tx.execute({
            ...rawPlan("insert outer values ('secret')"),
            ast,
          });
          await held.entered.promise;
          await tx.transaction(async () => {
            await nextTurns();
            held.resume.resolve();
            await nextTurns();
            await vi.advanceTimersByTimeAsync(6000);
          });
          await written;
        });

        expect(log.warn).toHaveBeenCalledExactlyOnceWith({
          event: 'runtime.statement.waiting-for-transaction',
          message: expect.any(String),
          activityId: ids[0],
          statementKind,
          tables,
        });
        expect(JSON.stringify(log.warn.mock.calls)).not.toMatch(/secret|insert outer/);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('is sent after a transaction that a client, such as the ORM, runs on a held connection', async () => {
    const { held, events, connection } = await hold();
    const written = connection.execute(rawPlan('insert outer'));
    await held.entered.promise;
    const call = await startActivityOn(connection, {
      kind: 'test-call',
      contentHash: async () => 'hash',
    });
    await expect(call.transaction(resumeThenFail(held))).rejects.toBe(failure);
    await call.end({ outcome: 'failed' });
    await written;
    expect(trace(events)).toMatch(/begin, rollback, insert outer sent$/);
  });

  it.each([
    { end: 'commit', callback: async () => {} },
    {
      end: 'rollback',
      callback: async () => {
        throw failure;
      },
    },
  ])(
    'is sent before the hooks for the $end of that transaction, which may await it',
    async ({ end, callback }) => {
      let written: Promise<unknown> | undefined;
      const { held, events, connection } = await hold(
        {},
        {
          name: 'awaits the earlier statement',
          familyId: 'sql',
          async activityEnded({ kind }) {
            if (kind === 'transaction') await written;
          },
        },
      );
      written = connection.execute(rawPlan('insert outer'));
      await held.entered.promise;
      const call = await startActivityOn(connection, {
        kind: 'test-call',
        contentHash: async () => 'hash',
      });
      await call
        .transaction(async () => {
          await nextTurns();
          held.resume.resolve();
          await nextTurns();
          await callback();
        })
        .catch((error: unknown) => expect(error).toBe(failure));
      await call.end({ outcome: 'succeeded' });
      expect(trace(events)).toMatch(new RegExp(`begin, ${end}, insert outer sent$`));
    },
  );

  it('is sent only after the ROLLBACK when the COMMIT of that transaction fails', async () => {
    const { held, events, connection } = await hold(
      { commit: new Error('commit failed') },
      {
        name: 'goes on while the transaction ends',
        familyId: 'sql',
        async activityEnded({ kind }) {
          if (kind === 'transaction') await nextTurns();
        },
      },
    );
    const written = connection.execute(rawPlan('insert outer'));
    await held.entered.promise;
    const call = await startActivityOn(connection, {
      kind: 'test-call',
      contentHash: async () => 'hash',
    });
    await expect(
      call.transaction(async () => {
        await nextTurns();
        held.resume.resolve();
        await nextTurns();
      }),
    ).rejects.toMatchObject({ code: 'RUNTIME.TRANSACTION_COMMIT_FAILED' });
    await written;
    await call.end({ outcome: 'failed' });
    expect(trace(events)).toMatch(/begin, commit, rollback, insert outer sent$/);
  });

  it('is sent only after the connection is destroyed when the COMMIT and the ROLLBACK fail', async () => {
    const { held, events, connection } = await hold({
      commit: new Error('commit failed'),
      rollback: new Error('rollback failed'),
    });
    const written = connection.execute(rawPlan('insert outer'));
    await held.entered.promise;
    const call = await startActivityOn(connection, {
      kind: 'test-call',
      contentHash: async () => 'hash',
    });
    await expect(
      call.transaction(async () => {
        await nextTurns();
        held.resume.resolve();
        await nextTurns();
      }),
    ).rejects.toMatchObject({ code: 'RUNTIME.TRANSACTION_COMMIT_FAILED' });
    await Promise.allSettled([written]);
    await call.end({ outcome: 'failed' });
    expect(trace(events)).toMatch(/begin, commit, rollback, destroy, insert outer sent$/);
  });

  it('is sent before BEGIN when a hook for the start of that transaction awaits it', async () => {
    let written: Promise<unknown> | undefined;
    const { held, events, connection } = await hold(
      {},
      {
        name: 'awaits the earlier statement',
        familyId: 'sql',
        async activityStarted({ kind }) {
          if (kind !== 'transaction') return;
          await nextTurns();
          held.resume.resolve();
          await written;
        },
      },
    );
    written = connection.execute(rawPlan('insert outer'));
    await held.entered.promise;
    const call = await startActivityOn(connection, {
      kind: 'test-call',
      contentHash: async () => 'hash',
    });
    await call.transaction(async () => {});
    await call.end({ outcome: 'succeeded' });
    expect(trace(events)).toMatch(/insert outer sent, begin, commit$/);
  });

  it('runs in a transaction that is opened by hand, so that a hook can put its statement into one', async () => {
    const { held, events, connection } = await hold();
    const transaction = await connection.transaction();
    const written = transaction.execute(rawPlan('insert outer'));
    await held.entered.promise;
    const savepoint = await transaction.transaction();
    held.resume.resolve();
    await written;
    await savepoint.commit();
    await transaction.commit();
    expect(trace(events)).toMatch(
      /SAVEPOINT sp_1, insert outer sent, RELEASE SAVEPOINT sp_1, commit$/,
    );
  });
});
