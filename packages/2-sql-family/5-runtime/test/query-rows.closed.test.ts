import { describe, expect, it } from 'vitest';
import { startActivityOn } from '../src/activity-handle';
import { withTransaction } from '../src/sql-runtime';
import { deferred, outcomeWithin } from './closed-runtime-stub';
import { answers, iteratorOf, queryRowsSetup, readers, traceFor } from './query-rows-fixtures';

const row = (id: number) => ({ done: false, value: { id } });
const done = { done: true, value: undefined };
const transactionClosed = { code: 'RUNTIME.TRANSACTION_CLOSED' };

describe.each(answers)('close() while rows are read that a driver gives %s', (answer) => {
  it.each([
    ['the driver', undefined],
    ['middleware', async () => ({ rows: [{ id: 1 }, { id: 2 }] })],
  ])('waits only for the first row of a loop over rows from %s', async (_source, onQuery) => {
    const setup = queryRowsSetup({ answer, ids: [1, 2], ...(onQuery ? { onQuery } : {}) });
    const rows = iteratorOf(setup.runtime.query(setup.plan));
    await rows.next();

    expect(await outcomeWithin(setup.runtime.close())).toEqual({ resolved: undefined });

    expect(await rows.next()).toEqual(row(2));
    expect(await rows.next()).toEqual(done);
  });

  it('waits while the driver has not answered', async () => {
    const held = deferred();
    const setup = queryRowsSetup({ answer, ids: [1], beforeRow: () => held.promise });
    const reading = setup.runtime.query(setup.plan).toArray();
    const closing = setup.runtime.close();

    expect(await outcomeWithin(closing, 20)).toBe('pending');
    held.resolve();

    expect(await reading).toEqual([{ id: 1 }]);
    await closing;
  });

  it('waits while the first row is with onRow', async () => {
    const held = deferred();
    const setup = queryRowsSetup({ answer, ids: [1], onRow: () => held.promise });
    const reading = setup.runtime.query(setup.plan).toArray();
    const closing = setup.runtime.close();

    expect(await outcomeWithin(closing, 20)).toBe('pending');
    held.resolve();

    expect(await reading).toEqual([{ id: 1 }]);
    await closing;
  });

  it.each([
    ['rows', [1]],
    ['no rows', []],
  ])('does not wait for activityEnded when the driver answered with %s', async (_answer, ids) => {
    const held = deferred();
    const entered = deferred();
    const setup = queryRowsSetup({
      answer,
      ids,
      onEnded: () => {
        entered.resolve();
        return held.promise;
      },
    });
    const reading = setup.runtime.query(setup.plan).toArray();
    await entered.promise;

    expect(await outcomeWithin(setup.runtime.close())).toEqual({ resolved: undefined });

    held.resolve();
    await reading;
  });
});

describe.each(answers)(
  'rows that a driver gives %s, of withTransaction once it has ended',
  (answer) => {
    const trace = (...events: string[]) => traceFor(answer, events);

    it.each(readers)('are refused when first %s then, and nothing is sent', async (_name, read) => {
      const setup = queryRowsSetup({ answer });
      const { rows } = await withTransaction(setup.runtime, async (tx) => ({
        rows: tx.query(setup.plan),
      }));

      await expect(read(rows)).rejects.toMatchObject({
        ...transactionClosed,
        message: expect.not.stringContaining('may have been sent'),
      });
      expect(setup.trace).toEqual([]);
    });

    it.each([
      ['another row waits', [1, 2]],
      ['no row is left', [1]],
    ])('are refused in a loop begun before, without reading on, when %s', async (_case, ids) => {
      const setup = queryRowsSetup({ answer, ids });
      const iterator = await withTransaction(setup.runtime, async (tx) => {
        const begun = iteratorOf(tx.query(setup.plan));
        await begun.next();
        return begun;
      });

      await expect(iterator.next()).rejects.toMatchObject({
        ...transactionClosed,
        message: expect.stringContaining('may have been sent'),
      });
      expect(await iterator.next()).toEqual(done);

      expect(setup.trace).toEqual(
        trace('sent', 'driver 1', 'onRow 1', 'decode 1', 'closed', 'ended stopped 1 driver'),
      );
    });

    it.each([
      ['return()', (rows: ReturnType<typeof iteratorOf>) => rows.return()],
      ['throw()', (rows: ReturnType<typeof iteratorOf>) => rows.throw(new Error('caller failed'))],
    ])('are done after %s, also when a read was under way', async (_case, stop) => {
      for (const underWay of [false, true]) {
        const setup = queryRowsSetup({ answer });
        const iterator = await withTransaction(setup.runtime, async (tx) => {
          const begun = iteratorOf(tx.query(setup.plan));
          await begun.next();
          const reading = underWay ? begun.next() : undefined;
          const stopping = Promise.allSettled([stop(begun)]);
          await reading;
          await stopping;
          return begun;
        });

        expect(await iterator.next()).toEqual(done);
      }
    });

    it.each([
      ['finished', undefined],
      ['failed', 1],
    ])('are done when the loop had %s before', async (_case, undecodable) => {
      const setup = queryRowsSetup({
        answer,
        ...(undecodable === undefined ? { ids: [] } : { undecodable }),
      });
      const iterator = await withTransaction(setup.runtime, async (tx) => {
        const begun = iteratorOf(tx.query(setup.plan));
        await begun.next().catch(() => undefined);
        return begun;
      });

      expect(await iterator.next()).toEqual(done);
    });

    it('are done when the first read was refused by an activity that had ended', async () => {
      const setup = queryRowsSetup({ answer });
      const iterator = await withTransaction(setup.runtime, async (tx) => {
        const handle = await startActivityOn(tx, {
          kind: 'test-call',
          contentHash: async () => 'hash',
        });
        await handle.end({ outcome: 'succeeded' });
        const refused = iteratorOf(handle.query(setup.plan));
        await expect(refused.next()).rejects.toMatchObject({
          code: 'RUNTIME.ACTIVITY_NOT_ACCEPTING_CHILDREN',
        });
        return refused;
      });

      expect(await iterator.next()).toEqual(done);
      expect(setup.trace).toEqual([]);
    });

    it.each(readers)(
      'stop at the first row that arrives after it, when %s',
      async (_name, read) => {
        const arrival = deferred();
        const requested = deferred();
        const setup = queryRowsSetup({
          answer,
          beforeRow: async (id) => {
            if (id !== 2) return;
            requested.resolve();
            await arrival.promise;
          },
        });
        const { settled } = await withTransaction(setup.runtime, async (tx) => {
          const reading = read(tx.query(setup.plan));
          const outcome = reading.then(undefined, (error: unknown) => error);
          await requested.promise;
          return { settled: outcome };
        });
        arrival.resolve();

        expect(await settled).toMatchObject(transactionClosed);
        // Row 2 arrives late: by itself, or with row 1 in one answer.
        expect(setup.trace).toEqual(
          answer === 'one by one'
            ? [
                'sent',
                'driver 1',
                'onRow 1',
                'decode 1',
                'driver 2',
                'onRow 2',
                'decode 2',
                'closed',
                'ended stopped 2 driver',
              ]
            : ['sent', 'onRow 1', 'decode 1', 'ended stopped 1 driver'],
        );
      },
    );
  },
);
