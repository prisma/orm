import { describe, expect, it } from 'vitest';
import { startActivityOn } from '../src/activity-handle';
import type { SqlMiddleware } from '../src/middleware/sql-middleware';
import { deferred } from './closed-runtime-stub';
import {
  createSetup,
  type DriverFailures,
  finalized,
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
  it.each([
    { end: 'rollback', outcome: 'rolled-back' },
    { end: 'commit', outcome: 'committed' },
  ] as const)(
    'is finalized with the $end of a transaction on its connection',
    async ({ end, outcome }) => {
      const { connection, entered, resume, events, contexts } = await hold();
      const written = connection.execute(plan);
      await entered;
      const transaction = await connection.transaction();
      resume();
      await written;
      expect(finalized(events)).toBe('');
      await transaction[end]();
      expect(finalized(events)).toBe(`statement:${outcome}, transaction:${outcome}`);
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
    expect(finalized(events)).toBe(
      'test-call:unknown, statement:rolled-back, transaction:rolled-back',
    );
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

  it('is finalized by itself when it is sent after the COMMIT', async () => {
    const heldCommit = deferred();
    const { connection, entered, resume, events } = await hold({
      commitHeldUntil: heldCommit.promise,
    });
    const written = connection.execute(plan);
    await entered;
    const transaction = await connection.transaction();
    const committed = transaction.commit();
    resume();
    await written;
    expect(finalized(events)).toBe('statement:committed');
    heldCommit.resolve();
    await committed;
    expect(finalized(events)).toBe('statement:committed, transaction:committed');
  });
});
