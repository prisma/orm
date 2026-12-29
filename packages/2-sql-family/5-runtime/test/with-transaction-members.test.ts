import { describe, expect, it } from 'vitest';
import { findActivitySource } from '../src/activity-handle';
import type { TransactionContext } from '../src/exports/index';
import { withTransaction, withTransactionMembers } from '../src/exports/index';
import { createSetup, rawPlan } from './transaction-activity-fixtures';

describe('the context withTransaction passes', () => {
  it('lists invalidated when spread, and shows it change when the transaction ends', async () => {
    const { runtime } = createSetup();

    const { context, copy } = await withTransaction(runtime, async (open) => ({
      context: open,
      copy: { ...open },
    }));

    expect({
      keys: Object.keys(context).sort(),
      copied: copy.invalidated,
      live: context.invalidated,
    }).toEqual({
      keys: ['execute', 'invalidated', 'query', 'transaction'],
      copied: false,
      live: true,
    });
  });
});

describe('withTransactionMembers', () => {
  it('adds the members and keeps the context accessors live', () => {
    let ended = false;
    const txCtx = {
      get invalidated() {
        return ended;
      },
    } as unknown as TransactionContext;

    const tx = withTransactionMembers(txCtx, { greeting: 'hello' });
    const before = tx.invalidated;
    ended = true;

    expect({ greeting: tx.greeting, before, after: tx.invalidated }).toEqual({
      greeting: 'hello',
      before: false,
      after: true,
    });
  });

  it('lists only the added members when spread, and reaches every member of the context', async () => {
    const { runtime } = createSetup();

    const seen = await withTransaction(runtime, async (context) => {
      const tx = withTransactionMembers(context, { greeting: 'hello' });
      return {
        spread: { ...tx },
        rows: await tx.query(rawPlan('select 1')).toArray(),
        stats: await tx.execute(rawPlan('update t set x = 1')),
        nested: await tx.transaction(async (savepoint) => savepoint.invalidated),
        sameSource: findActivitySource(tx) === findActivitySource(context),
      };
    });

    expect(seen).toEqual({
      spread: { greeting: 'hello' },
      rows: [{ id: 1 }, { id: 2 }],
      stats: { affectedRows: 1 },
      nested: false,
      sameSource: true,
    });
  });

  it('gives an added member precedence over the member of the context', async () => {
    const { runtime } = createSetup();
    const execute = async () => ({ affectedRows: 42 });

    const stats = await withTransaction(runtime, (context) =>
      withTransactionMembers(context, { execute }).execute(rawPlan('update t set x = 1')),
    );

    expect(stats).toEqual({ affectedRows: 42 });
  });

  it('refuses a member named invalidated, which would hide whether the transaction has ended', async () => {
    const { runtime } = createSetup();

    await expect(
      withTransaction(runtime, async (context) =>
        withTransactionMembers(context, { invalidated: false }),
      ),
    ).rejects.toThrow(
      new TypeError(
        'A transaction context cannot get a member named "invalidated", because `tx.invalidated` says whether the transaction has ended. Give the member another name.',
      ),
    );
  });
});
