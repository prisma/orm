import { type AsyncIterableResult, StatementRows } from '@internal/framework-components/runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withTransaction } from '../src/sql-runtime';
import { deferred, outcomeWithin } from './closed-runtime-stub';
import { type Query, queryRowsSetup, type Row, ways } from './query-rows-fixtures';

async function loop(rows: AsyncIterable<Row>): Promise<Row[]> {
  const read: Row[] = [];
  for await (const row of rows) read.push(row);
  return read;
}

const readers: ReadonlyArray<
  readonly [string, (rows: AsyncIterableResult<Row>) => PromiseLike<Row[]>]
> = [
  ['awaited', (rows) => rows.toArray()],
  ['looped over', loop],
];

const iteratorOf = (rows: AsyncIterable<Row>) => {
  const iterator = rows[Symbol.asyncIterator]();
  return {
    next: () => iterator.next(),
    return: async () => iterator.return?.(),
    throw: async (error: unknown) => iterator.throw?.(error),
  };
};

const row = (id: number) => ({ done: false, value: { id } });
const done = { done: true, value: undefined };
const consumed = { code: 'RUNTIME.ITERATOR_CONSUMED' };
const transactionClosed = { code: 'RUNTIME.TRANSACTION_CLOSED' };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe.each(ways)('rows of %s', (_name, way) => {
  describe.each(readers)('%s', (_reader, read) => {
    it.each([
      ['never waits', false],
      ['waits', true],
    ])('pass onRow, the row count and a codec that %s, one row at a time', async (_c, waits) => {
      const setup = queryRowsSetup({ ids: [1, 2], waits });

      const rows = await way(setup, async (query) => read(query()));

      expect({ rows, trace: setup.trace }).toEqual({
        rows: [{ id: 1 }, { id: 2 }],
        trace: [
          'sent',
          'driver 1',
          'onRow 1',
          'decode 1',
          'driver 2',
          'onRow 2',
          'decode 2',
          'ended succeeded 2 driver',
        ],
      });
      expect(setup.runtime.telemetry()?.outcome).toBe('success');
    });

    it.each([
      ['never waits', false],
      ['waits', true],
    ])(
      'are rows when a library has replaced the global Promise and a codec %s',
      async (_c, waits) => {
        vi.stubGlobal('Promise', class extends Promise<unknown> {});
        const setup = queryRowsSetup({ ids: [1, 2], waits });

        expect(await way(setup, async (query) => read(query()))).toEqual([{ id: 1 }, { id: 2 }]);
      },
    );

    it('end with the rows seen so far when decoding row 2 fails', async () => {
      const setup = queryRowsSetup({ undecodable: 2 });

      await expect(way(setup, async (query) => read(query()))).rejects.toMatchObject({
        code: 'RUNTIME.DECODE_FAILED',
      });

      expect(setup.trace).toEqual([
        'sent',
        'driver 1',
        'onRow 1',
        'decode 1',
        'driver 2',
        'onRow 2',
        'decode 2',
        'closed',
        'ended failed 2 driver',
      ]);
      expect(setup.runtime.telemetry()?.outcome).toBe('runtime-error');
    });

    it('report the decoding error when closing the driver rows fails too', async () => {
      const setup = queryRowsSetup({ undecodable: 1, closeError: new Error('close failed') });

      await expect(way(setup, async (query) => read(query()))).rejects.toMatchObject({
        code: 'RUNTIME.DECODE_FAILED',
      });

      expect(setup.trace.slice(-2)).toEqual(['closed', 'ended failed 1 driver']);
    });

    it('do not count row 2 when its onRow throws, and report that error when closing fails too', async () => {
      const refused = new Error('onRow refused');
      const setup = queryRowsSetup({
        closeError: new Error('close failed'),
        onRow: (id) => {
          if (id === 2) throw refused;
        },
      });

      await expect(way(setup, async (query) => read(query()))).rejects.toBe(refused);

      expect(setup.trace.slice(4)).toEqual([
        'driver 2',
        'onRow 2',
        'closed',
        'ended failed 1 driver',
      ]);
      expect(setup.runtime.telemetry()?.outcome).toBe('runtime-error');
    });

    it('do not close driver rows that failed by themselves', async () => {
      const failure = new Error('driver failed');
      const setup = queryRowsSetup({
        beforeRow: (id) => {
          if (id === 2) throw failure;
        },
      });

      await expect(way(setup, async (query) => read(query()))).rejects.toBe(failure);

      expect(setup.trace.slice(1)).toEqual([
        'driver 1',
        'onRow 1',
        'decode 1',
        'ended failed 1 driver',
      ]);
    });

    it('are refused when the signal aborts during onRow', async () => {
      const controller = new AbortController();
      const setup = queryRowsSetup({ onRow: () => controller.abort() });

      await expect(
        way(setup, async (query) => read(query({ signal: controller.signal }))),
      ).rejects.toMatchObject({ code: 'RUNTIME.ABORTED', details: { phase: 'decode' } });

      expect(setup.trace).toEqual([
        'sent',
        'driver 1',
        'onRow 1',
        'closed',
        'ended failed 1 driver',
      ]);
    });

    it('are refused when the signal aborts while the driver answers, once a row arrives', async () => {
      const controller = new AbortController();
      const setup = queryRowsSetup({ beforeRow: () => controller.abort() });

      await expect(
        way(setup, async (query) => read(query({ signal: controller.signal }))),
      ).rejects.toMatchObject({ code: 'RUNTIME.ABORTED', details: { phase: 'decode' } });
    });

    it('are empty when the signal aborts while the driver answers with no rows', async () => {
      const controller = new AbortController();
      const setup = queryRowsSetup({ ids: [], beforeRow: () => controller.abort() });

      const rows = await way(setup, async (query) => read(query({ signal: controller.signal })));

      expect({ rows, trace: setup.trace }).toEqual({
        rows: [],
        trace: ['sent', 'ended succeeded 0 driver'],
      });
    });

    it('come from middleware without onRow, decoded and counted', async () => {
      const setup = queryRowsSetup({
        onQuery: async () => ({ rows: [{ id: 7 }, { id: Promise.resolve(8) }] }),
      });

      const rows = await way(setup, async (query) => read(query()));

      expect({ rows, trace: setup.trace }).toEqual({
        rows: [{ id: 7 }, { id: 8 }],
        trace: ['decode 7', 'decode 8', 'ended succeeded 2 middleware'],
      });
    });
  });

  it('are never asked for one at a time when awaited', async () => {
    const next = vi.spyOn(StatementRows.prototype, 'next');
    try {
      const setup = queryRowsSetup({ ids: [1, 2] });
      await way(setup, async (query) => query());
      expect(next).not.toHaveBeenCalled();
    } finally {
      next.mockRestore();
    }
  });

  it('are the same array when awaited twice, and refuse a loop after it', async () => {
    const setup = queryRowsSetup({ ids: [1] });

    await way(setup, async (query) => {
      const rows = query();
      const first = await rows;
      expect(await rows).toBe(first);
      await expect(loop(rows)).rejects.toMatchObject(consumed);
    });

    expect(setup.trace.filter((event) => event === 'sent')).toHaveLength(1);
  });

  it('refuse a second loop and an await after a loop, and send nothing', async () => {
    const setup = queryRowsSetup({ ids: [1] });

    await way(setup, async (query) => {
      const rows = query();
      await loop(rows);
      await expect(loop(rows)).rejects.toMatchObject(consumed);
      await expect(rows.toArray()).rejects.toMatchObject(consumed);
    });

    expect(setup.trace.filter((event) => event === 'sent')).toHaveLength(1);
  });

  it('answer overlapping next() calls in order and send the statement once', async () => {
    const setup = queryRowsSetup({ ids: [1, 2] });

    const results = await way(setup, async (query) => {
      const iterator = iteratorOf(query());
      return Promise.all([
        iterator.next(),
        iterator.next(),
        iterator.next(),
        iterator.next(),
        iterator.return(),
      ]);
    });

    expect(results).toEqual([row(1), row(2), done, done, done]);
    expect(setup.trace.filter((event) => /sent|ended|closed/.test(event))).toEqual([
      'sent',
      'ended succeeded 2 driver',
    ]);
  });

  it('are done for a next() that waited behind one that failed', async () => {
    const setup = queryRowsSetup({ undecodable: 1 });

    const results = await way(setup, async (query) => {
      const iterator = iteratorOf(query());
      return Promise.allSettled([iterator.next(), iterator.next(), iterator.next()]);
    });

    expect(results).toMatchObject([
      { status: 'rejected', reason: { code: 'RUNTIME.DECODE_FAILED' } },
      { status: 'fulfilled', value: done },
      { status: 'fulfilled', value: done },
    ]);
    expect(setup.trace.slice(1)).toEqual([
      'driver 1',
      'onRow 1',
      'decode 1',
      'closed',
      'ended failed 1 driver',
    ]);
  });

  describe('when the caller stops', () => {
    const stop = async (query: Query, at: 'before' | 'after' | 'during') => {
      const iterator = iteratorOf(query());
      const reading = at === 'before' ? undefined : iterator.next();
      if (at === 'after') await reading;
      const stopped = await iterator.return();
      return { read: await reading, stopped, next: await iterator.next() };
    };

    it('before the first read, send nothing', async () => {
      const setup = queryRowsSetup();

      expect(await way(setup, (query) => stop(query, 'before'))).toEqual({
        read: undefined,
        stopped: done,
        next: done,
      });
      expect(setup.trace).toEqual([]);
    });

    it.each(['after', 'during'] as const)(
      '%s the first read, close the driver rows once',
      async (at) => {
        const setup = queryRowsSetup();

        expect(await way(setup, (query) => stop(query, at))).toEqual({
          read: row(1),
          stopped: done,
          next: done,
        });
        expect(setup.trace.slice(3)).toEqual(['decode 1', 'closed', 'ended stopped 1 driver']);
        expect(setup.runtime.telemetry()).toBeNull();
      },
    );

    it('report an error that closing raises, as a failed statement', async () => {
      const closeError = new Error('close failed');
      const setup = queryRowsSetup({ closeError });

      await expect(way(setup, (query) => stop(query, 'after'))).rejects.toBe(closeError);

      expect(setup.trace.slice(4)).toEqual(['closed', 'ended failed 1 driver']);
      expect(setup.runtime.telemetry()?.outcome).toBe('runtime-error');
    });
  });

  it('close the driver rows when the caller throws into them', async () => {
    const setup = queryRowsSetup();
    const failure = new Error('caller failed');

    await way(setup, async (query) => {
      const iterator = iteratorOf(query());
      await iterator.next();
      await expect(iterator.throw(failure)).rejects.toBe(failure);
      expect(await iterator.next()).toEqual(done);
    });

    expect(setup.trace.slice(4)).toEqual(['closed', 'ended stopped 1 driver']);
  });

  it('send nothing when the caller throws into them before the first read', async () => {
    const setup = queryRowsSetup();
    const failure = new Error('caller failed');

    await way(setup, async (query) => {
      const iterator = iteratorOf(query());
      await expect(iterator.throw(failure)).rejects.toBe(failure);
      expect(await iterator.next()).toEqual(done);
    });

    expect(setup.trace).toEqual([]);
  });

  it.each([
    ['another row waits', [1, 2]],
    ['no row is left', [1]],
  ])('are refused when the signal aborts between two rows and %s', async (_case, ids) => {
    const setup = queryRowsSetup({ ids });
    const controller = new AbortController();

    await expect(
      way(setup, async (query) => {
        for await (const _row of query({ signal: controller.signal })) controller.abort();
      }),
    ).rejects.toMatchObject({ code: 'RUNTIME.ABORTED', details: { phase: 'stream' } });

    expect(setup.trace.slice(1)).toEqual([
      'driver 1',
      'onRow 1',
      'decode 1',
      'closed',
      'ended failed 1 driver',
    ]);
  });
});

describe('throwing into the rows of the runtime', () => {
  it('records a failed statement in the telemetry', async () => {
    const setup = queryRowsSetup();
    const iterator = iteratorOf(setup.runtime.query(setup.plan));
    await iterator.next();

    await iterator.throw(new Error('caller failed')).catch(() => undefined);

    expect(setup.runtime.telemetry()?.outcome).toBe('runtime-error');
  });

  it('reports the error that closing raises instead, as a failed statement', async () => {
    const closeError = new Error('close failed');
    const setup = queryRowsSetup({ closeError });
    const iterator = iteratorOf(setup.runtime.query(setup.plan));
    await iterator.next();

    await expect(iterator.throw(new Error('caller failed'))).rejects.toBe(closeError);

    expect(setup.trace.slice(4)).toEqual(['closed', 'ended failed 1 driver']);
  });
});

describe('close() while rows are read', () => {
  it.each([
    ['the driver', undefined],
    ['middleware', async () => ({ rows: [{ id: 1 }, { id: 2 }] })],
  ])('waits only for the first row of a loop over rows from %s', async (_source, onQuery) => {
    const setup = queryRowsSetup({ ids: [1, 2], ...(onQuery ? { onQuery } : {}) });
    const rows = iteratorOf(setup.runtime.query(setup.plan));
    await rows.next();

    expect(await outcomeWithin(setup.runtime.close())).toEqual({ resolved: undefined });

    expect(await rows.next()).toEqual(row(2));
    expect(await rows.next()).toEqual(done);
  });

  it('waits while the first row is with onRow', async () => {
    const held = deferred();
    const setup = queryRowsSetup({ ids: [1], onRow: () => held.promise });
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

describe('rows of withTransaction once it has ended', () => {
  it.each(readers)('are refused when first %s then, and nothing is sent', async (_name, read) => {
    const setup = queryRowsSetup();
    const { rows } = await withTransaction(setup.runtime, async (tx) => ({
      rows: tx.query(setup.plan),
    }));

    await expect(read(rows)).rejects.toMatchObject(transactionClosed);
    expect(setup.trace).toEqual([]);
  });

  it.each([
    ['another row waits', [1, 2]],
    ['no row is left', [1]],
  ])('are refused in a loop begun before, without reading on, when %s', async (_case, ids) => {
    const setup = queryRowsSetup({ ids });
    const iterator = await withTransaction(setup.runtime, async (tx) => {
      const begun = iteratorOf(tx.query(setup.plan));
      await begun.next();
      return begun;
    });

    await expect(iterator.next()).rejects.toMatchObject(transactionClosed);
    expect(await iterator.next()).toEqual(done);

    expect(setup.trace.slice(4)).toEqual(['closed', 'ended stopped 1 driver']);
  });

  it.each([
    ['return()', (rows: ReturnType<typeof iteratorOf>) => rows.return()],
    ['throw()', (rows: ReturnType<typeof iteratorOf>) => rows.throw(new Error('caller failed'))],
  ])('are done after %s, also when a read was under way', async (_case, stop) => {
    for (const underWay of [false, true]) {
      const setup = queryRowsSetup();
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
    const setup = queryRowsSetup(undecodable === undefined ? { ids: [] } : { undecodable });
    const iterator = await withTransaction(setup.runtime, async (tx) => {
      const begun = iteratorOf(tx.query(setup.plan));
      await begun.next().catch(() => undefined);
      return begun;
    });

    expect(await iterator.next()).toEqual(done);
  });

  it.each(readers)('stop at the row that arrives after it, when %s', async (_name, read) => {
    const arrival = deferred();
    const requested = deferred();
    const setup = queryRowsSetup({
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
    expect(setup.trace.slice(4)).toEqual([
      'driver 2',
      'onRow 2',
      'decode 2',
      'closed',
      'ended stopped 2 driver',
    ]);
  });
});
