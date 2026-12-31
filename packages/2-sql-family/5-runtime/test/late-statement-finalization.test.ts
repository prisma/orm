import { describe, expect, it, vi } from 'vitest';
import { startActivityOn } from '../src/activity-handle';
import type { SqlMiddleware } from '../src/middleware/sql-middleware';
import { deferred } from './closed-runtime-stub';
import {
  createSetup,
  type DriverFailures,
  finalized,
  names,
  rawPlan,
} from './transaction-activity-fixtures';

const plan = rawPlan('insert outer');

/** A held connection with a middleware that keeps the first statement back until `resume`. */
async function hold(failures: DriverFailures = {}) {
  const [entered, resume] = [deferred(), deferred()];
  let first = true;
  const contexts: { parent: unknown; inTransaction: boolean }[] = [];
  const middleware: SqlMiddleware = {
    name: 'slow',
    familyId: 'sql',
    async beforeEncode(_plan, ctx) {
      if (!first) return;
      first = false;
      contexts.push({ parent: ctx.parent, inTransaction: ctx.inTransaction() });
      entered.resolve();
      await resume.promise;
    },
  };
  const setup = createSetup({ middleware: [middleware], failures });
  return {
    ...setup,
    entered: entered.promise,
    resume: () => resume.resolve(),
    contexts,
    connection: await setup.runtime.connection(),
  };
}

describe('a late statement that is sent in a transaction which was opened by hand after it', () => {
  it.each(['rollback', 'commit'] as const)(
    'is finalized unknown when it ends before the %s of a transaction on its connection',
    async (end) => {
      const { connection, entered, resume, events, contexts } = await hold();
      const written = connection.execute(plan);
      await entered;
      const transaction = await connection.transaction();
      resume();
      await written;
      expect(finalized(events)).toBe('statement:unknown');
      await transaction[end]();
      const outcome = end === 'commit' ? 'committed' : 'rolled-back';
      expect(finalized(events)).toBe(`statement:unknown, transaction:${outcome}`);
      expect(contexts).toEqual([{ parent: undefined, inTransaction: false }]);
    },
  );

  it('is finalized with the rollback of a savepoint', async () => {
    const { connection, entered, resume, events } = await hold();
    const transaction = await connection.transaction();
    const written = transaction.execute(plan);
    await entered;
    const savepoint = await transaction.transaction();
    resume();
    await written;
    await savepoint.rollback();
    expect(finalized(events)).toBe('statement:rolled-back, transaction:rolled-back');
    await transaction.commit();
    expect(finalized(events)).toBe(
      'statement:rolled-back, transaction:rolled-back, transaction:committed',
    );
  });

  it('is finalized with the outer transaction when the savepoint is released', async () => {
    const { connection, entered, resume, events } = await hold();
    const transaction = await connection.transaction();
    const written = transaction.query(plan).toArray();
    await entered;
    const savepoint = await transaction.transaction();
    resume();
    await written;
    await savepoint.commit();
    expect(finalized(events)).toBe('');
    await transaction.rollback();
    expect(finalized(events)).toBe(
      'statement:rolled-back, transaction:rolled-back, transaction:rolled-back',
    );
  });

  it('does not make the outer transaction unknown when it fails and its savepoint is rolled back', async () => {
    const { connection, entered, resume, events } = await hold({ execute: new Error('refused') });
    const transaction = await connection.transaction();
    const written = expect(transaction.execute(plan)).rejects.toThrow('refused');
    await entered;
    const savepoint = await transaction.transaction();
    resume();
    await written;
    await savepoint.rollback();
    await transaction.commit();
    expect(finalized(events)).toBe(
      'statement:rolled-back, transaction:rolled-back, transaction:committed',
    );
  });

  it('makes the client call above it unknown, because that has ended before the transaction', async () => {
    const { connection, entered, resume, events } = await hold();
    const call = await startActivityOn(connection, {
      kind: 'test-call',
      contentHash: async () => 'hash',
    });
    const written = call.execute(plan);
    await entered;
    const transaction = await connection.transaction();
    resume();
    await written;
    await call.end({ outcome: 'succeeded' });
    await transaction.rollback();
    expect(finalized(events)).toBe('statement:unknown, test-call:unknown, transaction:rolled-back');
  });

  it('is finalized unknown when it is sent after a failed COMMIT', async () => {
    const { connection, entered, resume, events } = await hold({ commit: new Error('busy') });
    const written = connection.execute(plan);
    await entered;
    const transaction = await connection.transaction();
    await expect(transaction.commit()).rejects.toThrow('busy');
    resume();
    await written;
    await transaction.rollback();
    expect(finalized(events)).toBe('transaction:unknown, statement:unknown');
  });

  it('is finalized unknown when it is sent while a COMMIT is under way that fails', async () => {
    const heldCommit = deferred();
    const { connection, entered, resume, events } = await hold({
      commit: new Error('busy'),
      commitHeldUntil: heldCommit.promise,
    });
    const written = connection.execute(plan);
    await entered;
    const transaction = await connection.transaction();
    const committed = expect(transaction.commit()).rejects.toThrow('busy');
    resume();
    await new Promise((resolve) => setImmediate(resolve));
    heldCommit.resolve();
    await Promise.all([committed, written]);
    expect(finalized(events).split(', ').sort()).toEqual([
      'statement:unknown',
      'transaction:unknown',
    ]);
  });

  it('is finalized unknown when it is sent while a RELEASE is under way that fails', async () => {
    const heldRelease = deferred();
    const { connection, entered, resume, events } = await hold({
      releaseSavepoint: new Error('busy'),
      savepointEndHeldUntil: heldRelease.promise,
    });
    const transaction = await connection.transaction();
    const written = transaction.execute(plan);
    await entered;
    const savepoint = await transaction.transaction();
    const released = expect(savepoint.commit()).rejects.toThrow('busy');
    resume();
    await new Promise((resolve) => setImmediate(resolve));
    heldRelease.resolve();
    await Promise.all([released, written]);
    await savepoint.rollback();
    await transaction.commit();
    expect(finalized(events)).toBe(
      'statement:unknown, transaction:rolled-back, transaction:committed',
    );
  });

  it('is finalized by itself when it is sent after a COMMIT that succeeds', async () => {
    const heldCommit = deferred();
    const { driver, connection, entered, resume, events } = await hold({
      commitHeldUntil: heldCommit.promise,
    });
    // As a database does, the stub answers the statement after the COMMIT.
    vi.mocked((await driver.acquireConnection()).execute).mockImplementation(async () => {
      await heldCommit.promise;
      await new Promise((resolve) => setImmediate(resolve));
      return { affectedRows: 1 };
    });
    const written = connection.execute(plan);
    await entered;
    const transaction = await connection.transaction();
    const committed = transaction.commit();
    resume();
    await new Promise((resolve) => setImmediate(resolve));
    heldCommit.resolve();
    await Promise.all([committed, written]);
    expect(finalized(events)).toBe('transaction:committed, statement:committed');
  });

  it('is finalized with the savepoint while its rows are still being read', async () => {
    const { connection, entered, resume, events } = await hold();
    const transaction = await connection.transaction();
    const rows = transaction.query(plan)[Symbol.asyncIterator]();
    const first = rows.next();
    await entered;
    const savepoint = await transaction.transaction();
    resume();
    await first;
    await savepoint.rollback();
    expect(finalized(events)).toBe('transaction:rolled-back');
    await rows.return?.();
    expect(finalized(events)).toBe('transaction:rolled-back, statement:rolled-back');
  });

  it('keeps its own outcome when the BEGIN before it is refused', async () => {
    const begin = deferred();
    const { connection, entered, resume, events } = await hold({
      begin: new Error('refused'),
      beginHeldUntil: begin.promise,
    });
    const written = connection.execute(plan);
    await entered;
    const beginning = expect(connection.transaction()).rejects.toThrow('refused');
    await vi.waitFor(() => expect(names(events)).toContain('begin'));
    begin.resolve();
    resume();
    await beginning;
    await written;
    expect(finalized(events)).toBe('transaction:rolled-back, statement:committed');
  });

  it('is finalized with its own transaction when the SAVEPOINT before it is refused', async () => {
    const opening = deferred();
    const { connection, entered, resume, events } = await hold({
      savepoint: new Error('refused'),
      savepointHeldUntil: opening.promise,
    });
    const transaction = await connection.transaction();
    const written = transaction.execute(plan);
    await entered;
    const savepoint = expect(transaction.transaction()).rejects.toThrow('refused');
    await vi.waitFor(() => expect(names(events)).toContain('SAVEPOINT sp_1'));
    resume();
    await written;
    opening.resolve();
    await savepoint;
    await transaction.commit();
    expect(finalized(events)).toBe(
      'transaction:rolled-back, statement:committed, transaction:committed',
    );
  });
});

describe('a statement on a connection where a start was refused although a transaction may be open', () => {
  const nextTurn = () => new Promise((resolve) => setImmediate(resolve));
  const statements = (events: Parameters<typeof finalized>[0]) =>
    finalized(events)
      .split(', ')
      .filter((event) => event.startsWith('statement'));

  /** A transaction whose `COMMIT` fails, and a second `BEGIN` that the database refuses, because the first transaction is still open. `commit` and `begin` answer when they are resolved. */
  async function failedCommit() {
    const [commit, begin] = [deferred(), deferred()];
    const setup = await hold({ commit: new Error('busy'), commitHeldUntil: commit.promise });
    const transaction = await setup.connection.transaction();
    vi.mocked((await setup.driver.acquireConnection()).beginTransaction).mockImplementation(
      async () => {
        await begin.promise;
        throw new Error('within a transaction');
      },
    );
    const committing = expect(transaction.commit()).rejects.toThrow('busy');
    const beginAgain = () =>
      expect(setup.connection.transaction()).rejects.toThrow('within a transaction');
    return { ...setup, transaction, commit, begin, committing, beginAgain };
  }

  it('is finalized unknown when it starts after the refused BEGIN, until the transaction is rolled back', async () => {
    const setup = await failedCommit();
    setup.resume();
    setup.commit.resolve();
    setup.begin.resolve();
    await setup.committing;
    await setup.beginAgain();

    await setup.connection.execute(plan);
    await setup.transaction.rollback();
    await setup.connection.execute(plan);

    expect(statements(setup.events)).toEqual(['statement:unknown', 'statement:committed']);
  });

  it('is finalized unknown when it started before and is sent after the refused BEGIN', async () => {
    const setup = await failedCommit();
    setup.commit.resolve();
    setup.begin.resolve();
    await setup.committing;
    const late = setup.connection.execute(plan);
    await setup.entered;
    await setup.beginAgain();
    setup.resume();
    await late;

    expect(statements(setup.events)).toEqual(['statement:unknown']);
  });

  it.each([
    ['the BEGIN is under way', true],
    ['the COMMIT and the BEGIN are under way', false],
  ])('is finalized unknown when it is sent while %s', async (_when, commitFailedBefore) => {
    const setup = await failedCommit();
    if (commitFailedBefore) {
      setup.commit.resolve();
      await setup.committing;
    }
    // The database answers in order, so the statement is answered last.
    vi.mocked((await setup.driver.acquireConnection()).execute).mockImplementation(async () => {
      await setup.begin.promise;
      await nextTurn();
      return { affectedRows: 1 };
    });
    const refused = setup.beginAgain();
    await nextTurn();
    setup.resume();
    const sent = setup.connection.execute(plan);
    await nextTurn();
    setup.commit.resolve();
    await setup.committing;
    setup.begin.resolve();
    await Promise.all([refused, sent]);

    expect(statements(setup.events)).toEqual(['statement:unknown']);
  });

  it('keeps its own outcome after two transactions were started at once and the second BEGIN was refused', async () => {
    const [first, second] = [deferred(), deferred()];
    const { driver, connection, resume, events } = await hold();
    resume();
    const driverConnection = await driver.acquireConnection();
    const begin = vi.mocked(driverConnection.beginTransaction);
    const succeed = begin.getMockImplementation();
    begin
      .mockImplementationOnce(async () => {
        await first.promise;
        return succeed!();
      })
      .mockImplementationOnce(async () => {
        await second.promise;
        throw new Error('within a transaction');
      });
    const opening = connection.transaction();
    await nextTurn();
    const refused = expect(connection.transaction()).rejects.toThrow('within a transaction');
    await nextTurn();
    first.resolve();
    const transaction = await opening;
    second.resolve();
    await refused;
    await transaction.commit();
    await connection.execute(plan);

    expect(statements(events)).toEqual(['statement:committed']);
  });

  it('is not finalized committed when it runs in a transaction that began while a refused one waited to begin', async () => {
    const answer = deferred();
    const { driver, connection, entered, resume, events } = await hold();
    const driverConnection = await driver.acquireConnection();
    vi.mocked(driverConnection.execute).mockImplementationOnce(async () => {
      await answer.promise;
      return { affectedRows: 1 };
    });
    const begin = vi.mocked(driverConnection.beginTransaction);
    const succeed = begin.getMockImplementation();
    begin
      .mockImplementationOnce(async () => succeed!())
      .mockImplementationOnce(async () => {
        throw new Error('within a transaction');
      });
    const late = connection.execute(plan);
    await entered;
    const opening = connection.transaction();
    const other = connection.execute(rawPlan('insert before the transaction'));
    const refused = expect(connection.transaction()).rejects.toThrow('within a transaction');
    const transaction = await opening;
    await nextTurn();
    answer.resolve();
    await Promise.all([other, refused]);
    resume();
    await late;
    await transaction.rollback();

    const ofLate = events.filter(
      ({ name, sql }) => name.startsWith('finalized') && sql === plan.sql,
    );
    expect(ofLate.map(({ name }) => name)).toEqual(['finalized:statement:unknown']);
  });

  it('is finalized unknown when a BEGIN was refused before the COMMIT failed', async () => {
    const setup = await failedCommit();
    setup.resume();
    setup.begin.resolve();
    await setup.beginAgain();
    setup.commit.resolve();
    await setup.committing;

    await setup.connection.execute(plan);
    await setup.transaction.rollback();
    await setup.connection.execute(plan);

    expect(statements(setup.events)).toEqual(['statement:unknown', 'statement:committed']);
  });

  it('is finalized unknown after a failed COMMIT and two further BEGINs that were refused at once', async () => {
    const setup = await failedCommit();
    setup.resume();
    setup.commit.resolve();
    await setup.committing;
    const refused = [setup.beginAgain(), setup.beginAgain()];
    await nextTurn();
    setup.begin.resolve();
    await Promise.all(refused);

    await setup.connection.execute(plan);
    await setup.transaction.rollback();
    await setup.connection.execute(plan);

    expect(statements(setup.events)).toEqual(['statement:unknown', 'statement:committed']);
  });

  it('is finalized unknown when a SAVEPOINT is refused in a transaction that was opened after it', async () => {
    const opening = deferred();
    const { driver, connection, entered, resume, events } = await hold({
      savepoint: new Error('refused'),
      savepointHeldUntil: opening.promise,
    });
    vi.mocked((await driver.acquireConnection()).execute).mockImplementation(async () => {
      await opening.promise;
      await nextTurn();
      return { affectedRows: 1 };
    });
    const written = connection.execute(plan);
    await entered;
    const transaction = await connection.transaction();
    const savepoint = expect(transaction.transaction()).rejects.toThrow('refused');
    await vi.waitFor(() => expect(names(events)).toContain('SAVEPOINT sp_1'));
    resume();
    await nextTurn();
    opening.resolve();
    await Promise.all([savepoint, written]);
    await transaction.rollback();

    expect(statements(events)).toEqual(['statement:unknown']);
  });
});

describe('a statement that is refused because its transaction has ended', () => {
  /** Keeps each statement whose SQL contains `late` back after its parameters were encoded. */
  const slowIntercept = (resume: Promise<void>): SqlMiddleware => ({
    name: 'slow intercept',
    familyId: 'sql',
    intercept: {
      async onExecute({ sql }) {
        if (sql.includes('late')) await resume;
        return undefined;
      },
    },
  });

  it('does not count against the transaction that runs then', async () => {
    const resume = deferred();
    const { runtime, events } = createSetup({ middleware: [slowIntercept(resume.promise)] });
    const connection = await runtime.connection();
    const transaction = await connection.transaction();
    const savepoint = await transaction.transaction();
    const late = expect(savepoint.execute(rawPlan('insert late'))).rejects.toMatchObject({
      code: 'RUNTIME.TRANSACTION_CLOSED',
    });
    // Longer than the turn for which nothing waits, so that the savepoint ends first.
    await new Promise((resolve) => setImmediate(resolve));
    await savepoint.rollback();
    resume.resolve();
    await late;
    await transaction.commit();
    expect(finalized(events)).toBe(
      'transaction:rolled-back, statement:rolled-back, transaction:committed',
    );
  });
});

describe('a transaction or savepoint that a middleware opens for each statement', () => {
  /** Opens one in `beforeEncode` and commits it in `hook`. */
  const around = (
    open: () => Promise<{ commit(): Promise<void> }>,
    hook: 'activityEnded' | 'activityFinalized',
  ): SqlMiddleware => {
    const opened = new WeakMap<object, { commit(): Promise<void> }>();
    return {
      name: 'around',
      familyId: 'sql',
      async beforeEncode(_plan, ctx) {
        opened.set(ctx, await open());
      },
      [hook]: async (_activity: unknown, _result: unknown, ctx: object) => {
        await opened.get(ctx)?.commit();
      },
    };
  };

  it('finalizes the statement committed when activityEnded commits the transaction', async () => {
    const { runtime, events } = createSetup({
      middleware: [around(() => connection.transaction(), 'activityEnded')],
    });
    const connection = await runtime.connection();
    await connection.execute(plan);
    expect(finalized(events)).toBe('transaction:committed, statement:committed');
  });

  it('commits the transaction in activityFinalized, although the outcome is unknown then', async () => {
    const { runtime, events } = createSetup({
      middleware: [around(() => connection.transaction(), 'activityFinalized')],
    });
    const connection = await runtime.connection();
    await connection.execute(plan);
    expect(finalized(events)).toBe('statement:unknown, transaction:committed');
    expect(names(events)).toContain('commit');
  });

  it('finalizes the statement with the outer transaction when activityEnded releases the savepoint', async () => {
    const { runtime, events } = createSetup({
      middleware: [around(() => transaction.transaction(), 'activityEnded')],
    });
    const transaction = await (await runtime.connection()).transaction();
    await transaction.execute(plan);
    expect(finalized(events)).toBe('');
    await transaction.commit();
    expect(finalized(events)).toBe(
      'statement:committed, transaction:committed, transaction:committed',
    );
  });
});
