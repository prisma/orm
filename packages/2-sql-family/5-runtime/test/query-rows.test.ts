import { mapRows, rowsOnFirstRead, StatementRows } from '@internal/framework-components/runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  answers,
  iteratorOf,
  loop,
  type Query,
  type QueryRowsOptions,
  queryRowsSetup,
  readers,
  traceFor,
  ways,
} from './query-rows-fixtures';

const row = (id: number) => ({ done: false, value: { id } });
const done = { done: true, value: undefined };
const consumedError = { code: 'RUNTIME.ITERATOR_CONSUMED' };

/** Every way in which the layer above can ask the rows of a statement for a single row. */
function spyOnReadsOfOneRow(): { readonly calls: () => number; readonly restore: () => void } {
  const { prototype } = StatementRows;
  const skippingQueue = Object.getOwnPropertySymbols(prototype).filter(
    ({ description }) => description === 'nextSkippingQueue',
  );
  const spies = ['next', ...skippingQueue].map((key) => vi.spyOn(prototype, key as 'next'));
  return {
    calls: () => spies.reduce((sum, { mock }) => sum + mock.calls.length, 0),
    restore: () => {
      for (const spy of spies) spy.mockRestore();
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe.each(answers.flatMap((answer) => ways.map(([name, way]) => [answer, name, way] as const)))(
  'rows that a driver gives %s, of %s',
  (answer, _name, way) => {
    const setupWith = (options: QueryRowsOptions = {}) => queryRowsSetup({ answer, ...options });
    const trace = (...events: string[]) => traceFor(answer, events);

    describe.each(readers)('%s', (_reader, read) => {
      it.each([
        ['never waits', false],
        ['waits', true],
      ])('pass onRow, the row count and a codec that %s, one row at a time', async (_c, waits) => {
        const setup = setupWith({ ids: [1, 2], waits });

        const rows = await way(setup, async (query) => read(query()));

        expect({ rows, trace: setup.trace }).toEqual({
          rows: [{ id: 1 }, { id: 2 }],
          trace: trace(
            'sent',
            'driver 1',
            'onRow 1',
            'decode 1',
            'driver 2',
            'onRow 2',
            'decode 2',
            'ended succeeded 2 driver',
          ),
        });
        expect(setup.runtime.telemetry()?.outcome).toBe('success');
      });

      it.each([
        ['never waits', false],
        ['waits', true],
      ])(
        'are rows when a library has replaced the global Promise and a codec %s',
        async (_c, waits) => {
          vi.stubGlobal(
            'Promise',
            class extends Promise<unknown> {
              done() {}
            },
          );
          const setup = setupWith({ ids: [1, 2], waits });

          expect(await way(setup, async (query) => read(query()))).toEqual([{ id: 1 }, { id: 2 }]);
        },
      );

      it('end with the rows seen so far when decoding row 2 fails', async () => {
        const setup = setupWith({ undecodable: 2 });

        await expect(way(setup, async (query) => read(query()))).rejects.toMatchObject({
          code: 'RUNTIME.DECODE_FAILED',
        });

        expect(setup.trace).toEqual(
          trace(
            'sent',
            'driver 1',
            'onRow 1',
            'decode 1',
            'driver 2',
            'onRow 2',
            'decode 2',
            'closed',
            'ended failed 2 driver',
          ),
        );
        expect(setup.runtime.telemetry()?.outcome).toBe('runtime-error');
      });

      it('report the decoding error when closing the driver rows fails too', async () => {
        const setup = setupWith({ undecodable: 1, closeError: new Error('close failed') });

        await expect(way(setup, async (query) => read(query()))).rejects.toMatchObject({
          code: 'RUNTIME.DECODE_FAILED',
        });

        expect(setup.trace).toEqual(
          trace('sent', 'driver 1', 'onRow 1', 'decode 1', 'closed', 'ended failed 1 driver'),
        );
      });

      it('tell a layer that holds something for them when a mapping function throws and closing fails too', async () => {
        const closeError = new Error('close failed');
        const setup = setupWith({ closeError });
        const ends: unknown[] = [];

        await way(setup, async (query) => {
          const held = rowsOnFirstRead(() => query(), {
            open: async () => undefined,
            close: async (_nothing, end) => {
              ends.push(end);
            },
          });
          const mapped = mapRows(held, () => {
            throw new Error('mapping failed');
          });
          await expect(read(mapped)).rejects.toThrow('mapping failed');
        });

        expect(ends).toEqual([
          answer === 'one by one'
            ? { outcome: 'failed', error: closeError }
            : { outcome: 'stopped' },
        ]);
      });

      it('do not count row 2 when its onRow throws, and report that error when closing fails too', async () => {
        const refused = new Error('onRow refused');
        const setup = setupWith({
          closeError: new Error('close failed'),
          onRow: (id) => {
            if (id === 2) throw refused;
          },
        });

        await expect(way(setup, async (query) => read(query()))).rejects.toBe(refused);

        expect(setup.trace).toEqual(
          trace(
            'sent',
            'driver 1',
            'onRow 1',
            'decode 1',
            'driver 2',
            'onRow 2',
            'closed',
            'ended failed 1 driver',
          ),
        );
        expect(setup.runtime.telemetry()?.outcome).toBe('runtime-error');
      });

      it('are not closed when the driver itself fails', async () => {
        const failure = new Error('driver failed');
        const setup = setupWith({
          beforeRow: (id) => {
            if (id === 2) throw failure;
          },
        });

        await expect(way(setup, async (query) => read(query()))).rejects.toBe(failure);

        expect(setup.trace).toEqual(
          answer === 'one by one'
            ? ['sent', 'driver 1', 'onRow 1', 'decode 1', 'ended failed 1 driver']
            : ['sent', 'ended failed 0 driver'],
        );
      });

      it('are refused when the signal aborts during onRow', async () => {
        const controller = new AbortController();
        const setup = setupWith({ onRow: () => controller.abort() });

        await expect(
          way(setup, async (query) => read(query({ signal: controller.signal }))),
        ).rejects.toMatchObject({ code: 'RUNTIME.ABORTED', details: { phase: 'decode' } });

        expect(setup.trace).toEqual(
          trace('sent', 'driver 1', 'onRow 1', 'closed', 'ended failed 1 driver'),
        );
      });

      it('are refused when the signal aborts while the driver answers, once a row arrives', async () => {
        const controller = new AbortController();
        const setup = setupWith({ beforeRow: () => controller.abort() });

        await expect(
          way(setup, async (query) => read(query({ signal: controller.signal }))),
        ).rejects.toMatchObject({ code: 'RUNTIME.ABORTED', details: { phase: 'decode' } });
      });

      it('are empty when the signal aborts while the driver answers with no rows', async () => {
        const controller = new AbortController();
        const setup = setupWith({ ids: [], beforeRow: () => controller.abort() });

        const rows = await way(setup, async (query) => read(query({ signal: controller.signal })));

        expect({ rows, trace: setup.trace }).toEqual({
          rows: [],
          trace: ['sent', 'ended succeeded 0 driver'],
        });
      });

      it('come from middleware without onRow, decoded and counted', async () => {
        const setup = setupWith({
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
      const reads = spyOnReadsOfOneRow();
      try {
        await way(setupWith({ ids: [1, 2] }), async (query) => query());
        expect(reads.calls()).toBe(0);

        await way(setupWith({ ids: [1, 2] }), async (query) => loop(query()));
        expect(reads.calls()).toBe(3);
      } finally {
        reads.restore();
      }
    });

    it('are the same array when awaited twice, and refuse a loop after it', async () => {
      const setup = setupWith({ ids: [1] });

      await way(setup, async (query) => {
        const rows = query();
        const first = await rows;
        expect(await rows).toBe(first);
        await expect(loop(rows)).rejects.toMatchObject(consumedError);
      });

      expect(setup.trace.filter((event) => event === 'sent')).toHaveLength(1);
    });

    it('refuse a second loop and an await after a loop, and send nothing', async () => {
      const setup = setupWith({ ids: [1] });

      await way(setup, async (query) => {
        const rows = query();
        await loop(rows);
        await expect(loop(rows)).rejects.toMatchObject(consumedError);
        await expect(rows.toArray()).rejects.toMatchObject(consumedError);
      });

      expect(setup.trace.filter((event) => event === 'sent')).toHaveLength(1);
    });

    it('answer overlapping next() calls in order and send the statement once', async () => {
      const setup = setupWith({ ids: [1, 2] });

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
      const setup = setupWith({ undecodable: 1 });

      const results = await way(setup, async (query) => {
        const iterator = iteratorOf(query());
        return Promise.allSettled([iterator.next(), iterator.next(), iterator.next()]);
      });

      expect(results).toMatchObject([
        { status: 'rejected', reason: { code: 'RUNTIME.DECODE_FAILED' } },
        { status: 'fulfilled', value: done },
        { status: 'fulfilled', value: done },
      ]);
      expect(setup.trace).toEqual(
        trace('sent', 'driver 1', 'onRow 1', 'decode 1', 'closed', 'ended failed 1 driver'),
      );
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
        const setup = setupWith();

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
          const setup = setupWith();

          expect(await way(setup, (query) => stop(query, at))).toEqual({
            read: row(1),
            stopped: done,
            next: done,
          });
          expect(setup.trace).toEqual(
            trace('sent', 'driver 1', 'onRow 1', 'decode 1', 'closed', 'ended stopped 1 driver'),
          );
          expect(setup.runtime.telemetry()).toBeNull();
        },
      );

      it.runIf(answer === 'one by one')(
        'report an error that closing raises, as a failed statement',
        async () => {
          const closeError = new Error('close failed');
          const setup = setupWith({ closeError });

          await expect(way(setup, (query) => stop(query, 'after'))).rejects.toBe(closeError);

          expect(setup.trace.slice(4)).toEqual(['closed', 'ended failed 1 driver']);
          expect(setup.runtime.telemetry()?.outcome).toBe('runtime-error');
        },
      );
    });

    it.each([
      ['', undefined, 'stopped'],
      [', whose error stays the one reported when closing fails', new Error('close'), 'failed'],
    ])(
      'close the driver rows when the caller throws into them%s',
      async (_n, closeError, outcome) => {
        const setup = setupWith(closeError ? { closeError } : {});
        const failure = new Error('caller failed');

        await way(setup, async (query) => {
          const iterator = iteratorOf(query());
          await iterator.next();
          await expect(iterator.throw(failure)).rejects.toBe(failure);
          expect(await iterator.next()).toEqual(done);
        });

        const ended = answer === 'one by one' ? outcome : 'stopped';
        expect(setup.trace).toEqual(
          trace('sent', 'driver 1', 'onRow 1', 'decode 1', 'closed', `ended ${ended} 1 driver`),
        );
      },
    );

    it('send nothing when the caller throws into them before the first read', async () => {
      const setup = setupWith();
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
      const setup = setupWith({ ids });
      const controller = new AbortController();

      await expect(
        way(setup, async (query) => {
          for await (const _row of query({ signal: controller.signal })) controller.abort();
        }),
      ).rejects.toMatchObject({ code: 'RUNTIME.ABORTED', details: { phase: 'stream' } });

      expect(setup.trace).toEqual(
        trace('sent', 'driver 1', 'onRow 1', 'decode 1', 'closed', 'ended failed 1 driver'),
      );
    });
  },
);

describe('throwing into the rows of the runtime', () => {
  it('records a failed statement in the telemetry', async () => {
    const setup = queryRowsSetup();
    const iterator = iteratorOf(setup.runtime.query(setup.plan));
    await iterator.next();

    await iterator.throw(new Error('caller failed')).catch(() => undefined);

    expect(setup.runtime.telemetry()?.outcome).toBe('runtime-error');
  });
});
