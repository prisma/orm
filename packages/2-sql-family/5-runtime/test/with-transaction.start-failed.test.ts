import { ifDefined } from '@internal/utils/defined';
import { describe, expect, it } from 'vitest';
import { withTransaction } from '../src/sql-runtime';
import { createSetup, names, rawPlan } from './transaction-activity-fixtures';

const lost = new Error('connection lost');

type HeldBeginState =
  | 'start-not-failed'
  | 'start-failed-nothing-stored'
  | 'start-failed-first-statement-may-be-stored';

const update = (heldBeginState: HeldBeginState | undefined) => {
  const { runtime, events } = createSetup({
    failures: {
      execute: lost,
      rollback: new Error('no longer usable'),
      ...ifDefined('heldBeginState', heldBeginState),
    },
  });
  const run = withTransaction(runtime, (tx) => tx.execute(rawPlan('update t set x = 1')));
  return { run, events };
};

describe('withTransaction when the first statement and the ROLLBACK after it fail', () => {
  it('passes the error on and destroys the connection when the driver says that the transaction never started', async () => {
    const { run, events } = update('start-failed-nothing-stored');

    await expect(run).rejects.toBe(lost);
    expect(names(events).at(-1)).toBe('destroy');
    expect(names(events)).toContain('finalized:transaction:rolled-back');
  });

  it('tells middleware that nobody knows the outcome when the driver says that the first statement may be stored', async () => {
    const { run, events } = update('start-failed-first-statement-may-be-stored');

    await expect(run).rejects.toBe(lost);
    expect(names(events).at(-1)).toBe('destroy');
    expect(names(events).filter((name) => name.startsWith('finalized:'))).toEqual([
      'finalized:statement:unknown',
      'finalized:transaction:unknown',
    ]);
  });

  it.each(['start-not-failed', undefined] as const)(
    'reports the failed ROLLBACK when the driver says %s',
    async (heldBeginState) => {
      const { run, events } = update(heldBeginState);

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
              'The database may still be working on the transaction. Wait until it has finished, and check that nothing of the transaction was stored before you run it again.',
          },
        ],
        details: { rollbackError: expect.objectContaining({ message: 'no longer usable' }) },
        cause: lost,
      });
      expect(names(events).at(-1)).toBe('destroy');
    },
  );
});
