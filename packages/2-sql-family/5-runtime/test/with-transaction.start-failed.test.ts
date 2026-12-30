import { describe, expect, it } from 'vitest';
import { withTransaction } from '../src/sql-runtime';
import { createSetup, names, rawPlan } from './transaction-activity-fixtures';

const lost = new Error('connection lost');

const update = (heldBeginFailed: boolean | 'unconfirmed' | undefined) => {
  const { runtime, events } = createSetup({
    failures: {
      execute: lost,
      rollback: new Error('no longer usable'),
      ...(heldBeginFailed === undefined ? {} : { heldBeginFailed }),
    },
  });
  const run = withTransaction(runtime, (tx) => tx.execute(rawPlan('update t set x = 1')));
  return { run, events };
};

describe('withTransaction when the first statement and the ROLLBACK after it fail', () => {
  it('passes the error on and destroys the connection when the driver says that the transaction never started', async () => {
    const { run, events } = update(true);

    await expect(run).rejects.toBe(lost);
    expect(names(events).at(-1)).toBe('destroy');
    expect(names(events)).toContain('finalized:transaction:rolled-back');
  });

  it('tells middleware that nobody knows the outcome when the driver says that the first statement may be stored', async () => {
    const { run, events } = update('unconfirmed');

    await expect(run).rejects.toBe(lost);
    expect(names(events).at(-1)).toBe('destroy');
    expect(names(events).filter((name) => name.startsWith('finalized:'))).toEqual([
      'finalized:statement:unknown',
      'finalized:transaction:unknown',
    ]);
  });

  it.each([false, undefined])(
    'reports the failed ROLLBACK when the driver says %s',
    async (heldBeginFailed) => {
      const { run, events } = update(heldBeginFailed);

      await expect(run).rejects.toMatchObject({
        code: 'RUNTIME.TRANSACTION_ROLLBACK_FAILED',
        why: 'The transaction failed, and so did the rollback after it, so its connection takes no more work. The cause is the error that made the transaction fail, and details.rollbackError is the one of the rollback.',
        nextActions: [
          {
            kind: 'user-choice',
            label:
              'Read the cause, which is the error that made the transaction fail, and mend what it names.',
          },
          {
            kind: 'user-choice',
            label:
              'Before you run the work of the transaction again, check that nothing of it is stored, on a database server only after the server has finished it.',
          },
        ],
        details: { rollbackError: expect.objectContaining({ message: 'no longer usable' }) },
        cause: lost,
      });
      expect(names(events).at(-1)).toBe('destroy');
    },
  );
});
