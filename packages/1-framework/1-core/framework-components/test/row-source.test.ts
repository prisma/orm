import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AsyncIterableResult, mapRows } from '../src/execution/async-iterable-result';
import { type DirectRows, RowSource } from '../src/execution/row-source';
import { rowsOnFirstRead } from '../src/execution/rows-on-first-read';
import type {
  ActivityContext,
  ParamRefMutator,
  RuntimeMiddleware,
} from '../src/execution/runtime-middleware';
import { StatementRows } from '../src/execution/statement-rows';
import { collect, contextFields, exec, type MockExec } from './statement-fixtures';

type Row = { readonly id: number };

const done = { done: true, value: undefined } as const;
const consumed = { code: 'RUNTIME.ITERATOR_CONSUMED' };

interface Options {
  readonly ids?: readonly number[];
  readonly closeError?: Error;
  /** What the driver fails with after its rows. */
  readonly driverError?: Error;
  /** Middleware hands over the rows, so that no step waits. */
  readonly supplied?: boolean;
}

function statement({ ids = [1, 2, 3], closeError, driverError, supplied }: Options = {}) {
  const trace: string[] = [];
  const middleware: RuntimeMiddleware<MockExec> = {
    name: 'trace',
    ...(supplied
      ? { intercept: { onQuery: async () => ({ rows: ids.map((id) => ({ id })) }) } }
      : {}),
    async onRow(row) {
      trace.push(`onRow ${row['id']}`);
    },
    async activityEnded(_activity, result) {
      if (result.kind === 'statement' && result.returns === 'rows') {
        trace.push(`ended ${result.outcome} ${result.rowCount}`);
      }
    },
  };
  const driver = (): AsyncIterable<Row> => {
    let index = 0;
    return {
      [Symbol.asyncIterator]: () => ({
        next: async () => {
          const id = ids[index++];
          if (id === undefined && driverError) throw driverError;
          return id === undefined ? done : { done: false, value: { id } };
        },
        return: async () => {
          trace.push('closed');
          if (closeError) throw closeError;
          return done;
        },
      }),
    };
  };
  const rows = new StatementRows<MockExec, ParamRefMutator, ActivityContext, Row>({
    begin: () => {
      trace.push('begin');
      return {
        middleware: [middleware],
        plan: exec,
        context: contextFields(),
        parent: undefined,
      };
    },
    open: (run) => run.openRows(exec, driver, (row) => ({ id: Number(row['id']) })),
    ended: (outcome) => trace.push(`rows ${outcome}`),
    closed: () => trace.push('done'),
  }) satisfies DirectRows<Row>;
  return { rows, trace };
}

describe('an awaited result', () => {
  it('takes every row of a row source at once and never calls next()', async () => {
    const { rows } = statement();
    rows.next = () => Promise.reject(new Error('next() was called'));

    expect(await new AsyncIterableResult(rows)).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
  });

  it('reads a generator with a method named `all` row by row', async () => {
    async function* rows() {
      yield 1;
    }
    const generator = Object.assign(rows(), { all: () => Promise.reject(new Error('all()')) });

    expect(await new AsyncIterableResult(generator)).toEqual([1]);
  });
});

describe('StatementRows', () => {
  it('begins on the first read and ends once', async () => {
    const { rows, trace } = statement({ ids: [1] });
    expect(trace).toEqual([]);

    await collect(rows);
    await rows.return();

    expect(trace).toEqual(['begin', 'onRow 1', 'rows succeeded', 'ended succeeded 1', 'done']);
  });

  it('refuses to be taken whole twice, or after a loop began, and sends nothing', async () => {
    const whole = statement({ ids: [1] });
    await whole.rows[RowSource]((row) => row);
    await expect(whole.rows[RowSource]((row) => row)).rejects.toMatchObject(consumed);
    await expect(whole.rows.next()).rejects.toMatchObject(consumed);

    const looped = statement({ ids: [1] });
    await looped.rows.next();
    await expect(looped.rows[RowSource]((row) => row)).rejects.toMatchObject(consumed);

    const begun = [...whole.trace, ...looped.trace].filter((event) => event === 'begin');
    expect(begun).toHaveLength(2);
  });

  it.each([
    ['ended', undefined],
    ['failed', new Error('driver failed')],
  ])('does not close driver rows that %s by themselves', async (_case, driverError) => {
    const { rows, trace } = statement({ ids: [1], ...(driverError ? { driverError } : {}) });

    await collect(rows).catch(() => undefined);

    expect(trace).toContain(driverError ? 'ended failed 1' : 'ended succeeded 1');
    expect(trace).not.toContain('closed');
  });

  describe('from which two results are made', () => {
    const refusedToSecond = {
      ...consumed,
      details: { consumedBy: 'otherResult' },
      why: expect.stringContaining('another result made from the same rows'),
      nextActions: [{ kind: 'edit-file', label: expect.stringContaining('only one result') }],
    };
    const itself = (result: AsyncIterableResult<Row>) => result;
    const mapped = (result: AsyncIterableResult<Row>) => mapRows(result, (row) => row);
    const layered = (result: AsyncIterableResult<Row>) => rowsOnFirstRead(() => result);
    const next = async (result: AsyncIterableResult<Row>) => result[Symbol.asyncIterator]().next();

    describe.each([
      ['directly', itself],
      ['with mapRows', mapped],
      ['with rowsOnFirstRead', layered],
    ])('%s', (_layer, layer) => {
      it.each<[string, (result: AsyncIterableResult<Row>) => Promise<unknown>, boolean]>([
        ['is asked for its first row', next, false],
        ['got its first row', next, true],
        ['is awaited', (result) => result.toArray(), false],
        ['was awaited', (result) => result.toArray(), true],
        ['was looped over', collect, true],
      ])('refuse every read of the second while or after the first %s', async (_n, read, wait) => {
        const { rows, trace } = statement();
        const first = layer(new AsyncIterableResult(rows));
        const second = layer(new AsyncIterableResult(rows));

        const reading = read(first);
        if (wait) await reading;

        await expect(collect(second)).rejects.toMatchObject(refusedToSecond);
        await expect(layer(new AsyncIterableResult(rows)).toArray()).rejects.toMatchObject(
          refusedToSecond,
        );
        await reading;
        expect(trace.filter((event) => event === 'begin')).toHaveLength(1);
      });
    });

    it('give the first every row, also when the second is read in between', async () => {
      const { rows } = statement();
      const first = new AsyncIterableResult(rows);
      const read: Row[] = [];

      for await (const row of first) {
        read.push(row);
        await expect(new AsyncIterableResult(rows).toArray()).rejects.toMatchObject(consumed);
      }

      expect(read).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
    });
  });

  it('sends its statement once when its first row is also asked for by hand', async () => {
    const { rows, trace } = statement();

    const byHand = rows.next();
    const byResult = mapRows(new AsyncIterableResult(rows), (row) => row)
      [Symbol.asyncIterator]()
      .next();

    await expect(byResult).rejects.toMatchObject(consumed);
    expect(await byHand).toEqual({ done: false, value: { id: 1 } });
    expect(trace.filter((event) => event === 'begin')).toHaveLength(1);
  });

  it.each([
    ['', undefined],
    [', whose error stays the one reported when closed throws too', new Error('closed failed')],
  ])('starts no activity when begin throws, and still calls closed%s', async (_n, closedError) => {
    const refused = new Error('refused');
    const trace: string[] = [];
    const rows = new StatementRows<MockExec, ParamRefMutator, ActivityContext, Row>({
      begin: () => {
        throw refused;
      },
      open: () => Promise.reject(new Error('open was called')),
      ended: () => trace.push('ended'),
      closed: () => {
        trace.push('closed');
        if (closedError) throw closedError;
      },
    });

    await expect(rows.next()).rejects.toBe(refused);
    expect(await rows.next()).toEqual(done);
    expect(trace).toEqual(['closed']);
  });

  it.each([false, true])(
    'settles overlapping reads in the order they were made (rows supplied: %s)',
    async (supplied) => {
      const { rows } = statement({ ids: [1, 2], supplied });
      const settled: unknown[] = [];

      await Promise.all(
        [rows.next(), rows.next(), rows.next(), rows.next()].map((read, index) =>
          read.then((result) => settled.push([index, result.value?.id])),
        ),
      );

      expect(settled).toEqual([
        [0, 1],
        [1, 2],
        [2, undefined],
        [3, undefined],
      ]);
    },
  );

  it.each([false, true])(
    'settles a failed read before those made after it (rows supplied: %s)',
    async (supplied) => {
      const mapped = mapRows(
        new AsyncIterableResult(statement({ ids: [1, 2], supplied }).rows),
        ({ id }) => {
          if (id === 2) throw new Error('mapping failed');
          return id;
        },
      );
      const iterator = mapped[Symbol.asyncIterator]();
      const settled: unknown[] = [];

      await Promise.all(
        [iterator.next(), iterator.next(), iterator.next()].map((read) =>
          read.then(
            (result) => settled.push(result.value),
            (error: Error) => settled.push(error.message),
          ),
        ),
      );

      expect(settled).toEqual([1, 'mapping failed', undefined]);
    },
  );

  it('sends the statement once when starting it asks for the next row', async () => {
    const trace: string[] = [];
    let nested: Promise<IteratorResult<Row, void>> | undefined;
    const rows = new StatementRows<MockExec, ParamRefMutator, ActivityContext, Row>({
      begin: () => {
        trace.push('begin');
        nested ??= rows.next();
        return { middleware: [], plan: exec, context: contextFields(), parent: undefined };
      },
      open: (run) => {
        trace.push('open');
        return run.openRows(
          exec,
          () => [{ id: 1 }, { id: 2 }],
          (row) => ({ id: Number(row['id']) }),
        );
      },
    });

    expect(await rows.next()).toEqual({ done: false, value: { id: 1 } });
    expect(await nested).toEqual({ done: false, value: { id: 2 } });
    expect(trace).toEqual(['begin', 'open']);
  });

  it.each(['return', 'throw'] as const)(
    'lets a reading of every row finish before %s()',
    async (stop) => {
      const { rows, trace } = statement({ ids: [1, 2] });
      const failure = new Error('caller');

      const reading = rows[RowSource](({ id }) => id);
      const stopping = rows[stop](failure).then(
        (result) => {
          trace.push('stopped');
          return result;
        },
        (error: unknown) => {
          trace.push('stopped');
          return error;
        },
      );

      expect(await reading).toEqual([1, 2]);
      expect(await stopping).toEqual(stop === 'return' ? done : failure);
      expect(trace).toEqual([
        'begin',
        'onRow 1',
        'onRow 2',
        'rows succeeded',
        'ended succeeded 2',
        'done',
        'stopped',
      ]);
    },
  );

  it('answers many overlapping reads of rows that are already there', async () => {
    const ids = Array.from({ length: 20_000 }, (_, index) => index);
    const { rows } = statement({ ids, supplied: true });

    const results = await Promise.all(ids.map(() => rows.next()));

    expect(results.map((result) => result.value?.id)).toEqual(ids);
  });
});

describe('a loop over a result made from others', () => {
  /** How many turns of the microtask queue a row takes that is already there. */
  async function turnsPerRow(rows: AsyncIterableResult<number>): Promise<number> {
    const iterator = rows[Symbol.asyncIterator]();
    await iterator.next();
    let arrived = false;
    const reading = iterator.next().then(() => {
      arrived = true;
    });
    let turns = 0;
    for (; !arrived && turns < 100; turns++) await undefined;
    await reading;
    return turns;
  }

  it('gets a row in as many turns as over one result', async () => {
    const one = () => rowsOnFirstRead(() => [1, 2, 3]);
    let many = one();
    for (let layer = 0; layer < 3; layer++) {
      const inner = many;
      const checked = rowsOnFirstRead(() => inner, { check: () => undefined });
      const mapped = mapRows(checked, (value) => value + 1);
      many = rowsOnFirstRead(() => mapped, { open: async () => undefined });
    }

    expect(await turnsPerRow(many)).toBe(await turnsPerRow(one()));
  });
});

describe('the answer of a driver', () => {
  type Values = readonly [id: number];
  type Answer = AsyncIterable<Values> | Iterable<Values>;
  const values: readonly Values[] = [[1], [2]];
  async function* fetched(): AsyncGenerator<Values, void, unknown> {
    yield* values;
  }

  const answers: ReadonlyArray<readonly [string, () => Answer | Promise<Answer>]> = [
    ['rows it fetches as they are read', fetched],
    ['every row at once', () => values],
    // As `for await` does over an iterable that is not asynchronous.
    ['every row at once, as promises', () => values.map(async (row) => row) as never],
    ['a promise of rows it fetches', async () => fetched()],
    ['a promise of every row', async () => values],
    ['the result of another query', () => new AsyncIterableResult(fetched())],
  ];

  async function read(runDriver: () => Answer | Promise<Answer>, onRow?: (row: object) => void) {
    const made: Values[] = [];
    let rowCount: number | undefined;
    const middleware: RuntimeMiddleware<MockExec> = {
      name: 'observer',
      ...(onRow ? { onRow: async (row: object) => onRow(row) } : {}),
      async activityEnded(_activity, result) {
        if (result.kind === 'statement' && result.returns === 'rows') rowCount = result.rowCount;
      },
    };
    const rows = new StatementRows<MockExec, ParamRefMutator, ActivityContext, unknown>({
      begin: () => ({
        middleware: [middleware],
        plan: exec,
        context: contextFields(),
        parent: undefined,
      }),
      open: (run) =>
        run.openRows<Values, unknown>(
          exec,
          runDriver,
          (row) => row,
          (row) => {
            made.push(row);
            return { id: row[0] };
          },
        ),
    });
    return { rows: await new AsyncIterableResult(rows), made, rowCount };
  }

  it.each(answers)('may be %s', async (_name, runDriver) => {
    expect(await read(runDriver)).toEqual({ rows: values, made: [], rowCount: 2 });
  });

  it.each(answers)('becomes records when a middleware has onRow: %s', async (_name, runDriver) => {
    const seen: object[] = [];
    const answer = await read(runDriver, (row) => {
      seen.push({ ...row });
      Object.assign(row, { changed: true });
    });

    expect({ ...answer, seen }).toEqual({
      rows: [
        { id: 1, changed: true },
        { id: 2, changed: true },
      ],
      made: values,
      rowCount: 2,
      seen: [{ id: 1 }, { id: 2 }],
    });
  });

  it('fails the statement when its promise rejects', async () => {
    const failure = new Error('driver failed');
    await expect(read(() => Promise.reject(failure))).rejects.toBe(failure);
  });

  it('is not closed when its next() throws instead of rejecting', async () => {
    const failure = new Error('driver failed');
    const close = vi.fn(async () => done);
    const runDriver = () => ({
      [Symbol.asyncIterator]: () => ({
        next: () => {
          throw failure;
        },
        return: close,
      }),
    });

    await expect(read(runDriver)).rejects.toBe(failure);
    expect(close).not.toHaveBeenCalled();
  });
});

describe('a result that was read and is kept', () => {
  setFlagsFromString('--expose-gc');
  const collectGarbage: () => void = runInNewContext('gc');

  it.each([
    ['awaited', (rows: AsyncIterableResult<Row>) => rows.toArray()],
    ['looped over', (rows: AsyncIterableResult<Row>) => collect(rows)],
  ])('does not keep the statement in memory: %s', async (_name, read) => {
    const begin = () => {
      const context = contextFields();
      const held = new WeakRef(context);
      const rows = new StatementRows<MockExec, ParamRefMutator, ActivityContext, Row>({
        begin: () => ({ middleware: [], plan: exec, context, parent: undefined }),
        open: (run) =>
          run.openRows(
            exec,
            () => [{ id: 1 }],
            (row) => ({ id: Number(row['id']) }),
          ),
        closed: () => context.now(),
      });
      return { result: new AsyncIterableResult(rows), held };
    };
    const { result, held } = begin();
    await read(result);

    // V8 may still compile code in the background, which holds what the code last worked with.
    await vi.waitFor(() => {
      collectGarbage();
      expect(held.deref() === undefined).toBe(true);
    });
    expect(result).toBeInstanceOf(AsyncIterableResult);
  });
});

describe('when a library has replaced the global Promise', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  type Rows = AsyncIterableResult<{ readonly id: number }>;
  const waiting = (): Rows =>
    new AsyncIterableResult(
      new StatementRows<MockExec, ParamRefMutator, ActivityContext, { readonly id: number }>({
        begin: () => ({ middleware: [], plan: exec, context: contextFields(), parent: undefined }),
        open: (run) =>
          run.openRows(
            exec,
            () => [{ id: 1 }, { id: 2 }],
            async (row) => ({ id: Number(row['id']) }),
          ),
      }),
    );
  const mapped = (rows: Rows) => mapRows(rows, ({ id }) => ({ id }));
  const layers: ReadonlyArray<readonly [string, () => Rows]> = [
    ['a statement', waiting],
    ['mapped rows', () => mapped(mapped(waiting()))],
    ['rows opened on the first read', () => mapped(rowsOnFirstRead(waiting))],
    ['checked rows', () => mapped(rowsOnFirstRead(waiting, { check: () => undefined }))],
    ['held rows', () => mapped(rowsOnFirstRead(waiting, { open: async () => undefined }))],
  ];

  describe.each(layers)('%s whose reading waits', (_name, make) => {
    beforeEach(() => {
      // The promises of bluebird and some others have a method `done`.
      vi.stubGlobal(
        'Promise',
        class extends Promise<unknown> {
          done() {}
        },
      );
    });

    it('gives rows, not promises, awaited and looped over', async () => {
      expect({ awaited: await make().toArray(), looped: await collect(make()) }).toEqual({
        awaited: [{ id: 1 }, { id: 2 }],
        looped: [{ id: 1 }, { id: 2 }],
      });
    });

    it('gives them to reads that overlap', async () => {
      const iterator = make()[Symbol.asyncIterator]();

      expect(await Promise.all([iterator.next(), iterator.next(), iterator.next()])).toEqual([
        { done: false, value: { id: 1 } },
        { done: false, value: { id: 2 } },
        done,
      ]);
    });
  });
});

describe('an iterator that leaves done out of its results', () => {
  const values = ['a', 'b'];
  const steps = () => {
    let index = 0;
    // As a hand-written iterator may, against the type.
    return (): IteratorResult<string, void> =>
      index < values.length ? ({ value: values[index++] } as IteratorResult<string, void>) : done;
  };
  const rowsOf = (next: () => unknown) =>
    new AsyncIterableResult(
      Object.assign(generatedNothing(), { next }) as AsyncGenerator<string, void, unknown>,
    );
  async function* generatedNothing(): AsyncGenerator<string, void, unknown> {}

  it.each([
    ['promises', (next: () => unknown) => async () => next()],
    ['plain results', (next: () => unknown) => next],
  ])('gives its rows when it answers with %s', async (_name, answer) => {
    const mapped = () =>
      mapRows(
        rowsOnFirstRead(() => rowsOf(answer(steps()))),
        (value) => value,
      );

    expect({ awaited: await mapped().toArray(), looped: await collect(mapped()) }).toEqual({
      awaited: values,
      looped: values,
    });
  });
});

describe('mapRows', () => {
  const readers: ReadonlyArray<
    readonly [string, <T>(rows: AsyncIterableResult<T>) => PromiseLike<T[]>]
  > = [
    ['awaited', (rows) => rows.toArray()],
    ['looped over', (rows) => collect(rows)],
  ];

  async function* generated() {
    yield { id: 1 };
    yield { id: 2 };
  }

  describe.each(readers)('%s', (_name, read) => {
    it('passes each row through every map, in order', async () => {
      const { rows } = statement({ ids: [1, 2] });
      const doubled = mapRows(new AsyncIterableResult(rows), ({ id }) => id * 2);

      expect(await read(mapRows(doubled, (id) => `#${id}`))).toEqual(['#2', '#4']);
    });

    it('maps the rows of a generator', async () => {
      const mapped = mapRows(new AsyncIterableResult(generated()), ({ id }) => id);

      expect(await read(mapped)).toEqual([1, 2]);
    });

    it('stops the statement at the row whose map throws, and reports that error', async () => {
      const failure = new Error('map failed');
      const { rows, trace } = statement({ closeError: new Error('close failed') });
      const mapped = mapRows(new AsyncIterableResult(rows), ({ id }) => {
        if (id === 2) throw failure;
        return id;
      });

      await expect(read(mapped)).rejects.toBe(failure);

      expect(trace.slice(1, 4)).toEqual(['onRow 1', 'onRow 2', 'closed']);
    });

    it('ends that statement as stopped', async () => {
      const { rows, trace } = statement();
      const mapped = mapRows(new AsyncIterableResult(rows), () => {
        throw new Error('map failed');
      });

      await expect(read(mapped)).rejects.toThrow('map failed');

      expect(trace.slice(1)).toEqual([
        'onRow 1',
        'closed',
        'rows stopped',
        'ended stopped 1',
        'done',
      ]);
    });
  });

  it('takes the rows, so that the mapped result cannot be read and sends nothing', async () => {
    const { rows, trace } = statement({ ids: [1] });
    const result = new AsyncIterableResult(rows);
    const mapped = mapRows(result, ({ id }) => id);

    await expect(result.toArray()).rejects.toMatchObject({
      ...consumed,
      details: { consumedBy: 'mappedResult' },
    });
    await expect(collect(result)).rejects.toMatchObject(consumed);
    expect(trace).toEqual([]);
    expect(await mapped).toEqual([1]);
  });

  it.each(readers)(
    'refuses a result that was already %s, on the first read',
    async (_name, read) => {
      const { rows, trace } = statement({ ids: [1] });
      const result = new AsyncIterableResult(rows);
      await read(result);

      await expect(mapRows(result, ({ id }) => id).toArray()).rejects.toMatchObject(consumed);
      expect(trace.filter((event) => event === 'begin')).toHaveLength(1);
    },
  );

  it('gives a read that waited behind a failed map no row, and reads none for it', async () => {
    const { rows, trace } = statement();
    const iterator = mapRows(new AsyncIterableResult(rows), () => {
      throw new Error('map failed');
    })[Symbol.asyncIterator]();

    expect(await Promise.allSettled([iterator.next(), iterator.next()])).toMatchObject([
      { status: 'rejected' },
      { status: 'fulfilled', value: done },
    ]);
    expect(trace.filter((event) => event.startsWith('onRow'))).toEqual(['onRow 1']);
  });

  it('settles overlapping reads in the order they were asked for when one fails', async () => {
    const { rows } = statement({ ids: [1, 2, 3] });
    const iterator = mapRows(new AsyncIterableResult(rows), ({ id }) => {
      if (id === 2) throw new Error('map failed');
      return id;
    })[Symbol.asyncIterator]();
    const settled: string[] = [];

    await Promise.all(
      [1, 2, 3, 4].map((read) =>
        iterator.next().then(
          () => settled.push(`${read}`),
          () => settled.push(`${read} failed`),
        ),
      ),
    );

    expect(settled).toEqual(['1', '2 failed', '3', '4']);
  });

  it('stops the statement when the caller throws into a loop over it', async () => {
    const failure = new Error('caller failed');
    const { rows, trace } = statement();
    const iterator = mapRows(new AsyncIterableResult(rows), ({ id }) => id)[Symbol.asyncIterator]();
    await iterator.next();

    await expect(iterator.throw?.(failure)).rejects.toBe(failure);

    expect(await iterator.next()).toEqual(done);
    expect(trace).toContain('ended stopped 1');
  });
});
