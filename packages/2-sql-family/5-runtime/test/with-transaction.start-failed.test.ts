import { describe, expect, it } from 'vitest';
import { withTransaction } from '../src/sql-runtime';
import { createSetup, names, rawPlan } from './transaction-activity-fixtures';

const lost = new Error('connection lost');

const update = (heldBeginFailed: boolean | undefined) => {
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

  it.each([false, undefined])(
    'reports the failed ROLLBACK when the driver says %s',
    async (heldBeginFailed) => {
      const { run, events } = update(heldBeginFailed);

      await expect(run).rejects.toMatchObject({
        code: 'RUNTIME.TRANSACTION_ROLLBACK_FAILED',
        cause: lost,
      });
      expect(names(events).at(-1)).toBe('destroy');
    },
  );
});
