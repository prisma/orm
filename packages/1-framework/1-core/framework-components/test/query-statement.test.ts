import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { AsyncIterableResult, mapRows } from '../src/execution/async-iterable-result';
import { queryStatement } from '../src/execution/query-statement';
import type {
  ActivityContext,
  ParamRefMutator,
  RuntimeMiddleware,
} from '../src/execution/runtime-middleware';
import { firstRead } from './first-read-rows-fixtures';
import { consumedError, done, type Row, statement } from './query-statement-fixtures';
import { collect, contextFields, exec, type MockExec } from './statement-fixtures';

describe('an awaited result', () => {
  it('takes every row of a statement in one turn when all are there', async () => {
    const { result, trace } = statement({ suppliedByMiddleware: true });

    expect(await result).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
    expect(trace.at(-1)).toBe('done');
  });

  it('does not wait between the rows of a statement that are all there', async () => {
    const { result } = statement({ suppliedByMiddleware: true });
    const order: unknown[] = [];

    await mapRows(result, ({ id }) => {
      if (id === 1) queueMicrotask(() => order.push('next turn'));
      order.push(id);
    });

    expect(order).toEqual([1, 2, 3, 'next turn']);
  });

  it('reads a generator with a method named `all` row by row', async () => {
    async function* rows() {
      yield 1;
    }
    const generator = Object.assign(rows(), { all: () => Promise.reject(new Error('all()')) });

    expect(await AsyncIterableResult.fromGenerator(generator)).toEqual([1]);
  });
});

/** The iterator of a loop, which has every method of a generator. */
const iteratorOf = <Row>(result: AsyncIterableResult<Row>) =>
  result[Symbol.asyncIterator]() as AsyncGenerator<Row, void, unknown>;

describe('queryStatement', () => {
  it('begins on the first read and ends once', async () => {
    const { result, trace } = statement({ ids: [1] });
    expect(trace).toEqual([]);

    const rows = iteratorOf(result);
    await collect(rows);
    await rows.return();

    expect(trace).toEqual(['begin', 'onRow 1', 'rows succeeded', 'ended succeeded 1', 'done']);
  });

  it.each([
    ['ended', undefined],
    ['failed', new Error('driver failed')],
  ])('does not close driver rows that %s by themselves', async (_case, driverError) => {
    const { result, trace } = statement({ ids: [1], ...(driverError ? { driverError } : {}) });

    await collect(result).catch(() => undefined);

    expect(trace).toContain(driverError ? 'ended failed 1' : 'ended succeeded 1');
    expect(trace).not.toContain('closed');
  });

  it.each([
    ['', undefined],
    [', whose error stays the one reported when closed throws too', new Error('closed failed')],
  ])('starts no activity when begin throws, and still calls closed%s', async (_n, closedError) => {
    const refused = new Error('refused');
    const trace: string[] = [];
    const result = queryStatement<MockExec, ParamRefMutator, ActivityContext, Row>({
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

    const rows = iteratorOf(result);
    await expect(rows.next()).rejects.toBe(refused);
    expect(await rows.next()).toEqual(done);
    expect(trace).toEqual(['closed']);
  });

  it.each([false, true])(
    'settles overlapping reads in the order they were made (rows suppliedByMiddleware: %s)',
    async (suppliedByMiddleware) => {
      const { result } = statement({ ids: [1, 2], suppliedByMiddleware });
      const rows = iteratorOf(result);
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
    'settles a failed read before those made after it (rows suppliedByMiddleware: %s)',
    async (suppliedByMiddleware) => {
      const mapped = mapRows(statement({ ids: [1, 2], suppliedByMiddleware }).result, ({ id }) => {
        if (id === 2) throw new Error('mapping failed');
        return id;
      });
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
    const rows: AsyncGenerator<Row, void, unknown> = iteratorOf(
      queryStatement<MockExec, ParamRefMutator, ActivityContext, Row>({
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
      }),
    );

    expect(await rows.next()).toEqual({ done: false, value: { id: 1 } });
    expect(await nested).toEqual({ done: false, value: { id: 2 } });
    expect(trace).toEqual(['begin', 'open']);
  });

  it('answers many overlapping reads of rows that are already there', async () => {
    const ids = Array.from({ length: 20_000 }, (_, index) => index);
    const { result } = statement({ ids, suppliedByMiddleware: true });

    const rows = iteratorOf(result);
    const results = await Promise.all(ids.map(() => rows.next()));

    expect(results.map((result) => result.value?.id)).toEqual(ids);
  });
});

describe('steps that give something else than a result, in a loop', () => {
  it.each([
    ['nothing', () => undefined],
    ['a promise of nothing', async () => undefined],
  ])('end the statement as failed, once: %s', async (_what, next) => {
    const ended: string[] = [];
    const result = queryStatement<MockExec, ParamRefMutator, ActivityContext, Row>({
      begin: () => ({
        middleware: [],
        plan: exec,
        context: contextFields(),
        parent: undefined,
      }),
      open: async () => ({ next, close: async () => {} }) as never,
      ended: (outcome) => ended.push(outcome),
      closed: () => ended.push('closed'),
    });

    await expect(collect(result)).rejects.toThrow(TypeError);
    expect(ended).toEqual(['failed', 'closed']);
  });
});

describe('a loop over a result made from others', () => {
  /** Counts the turns of the microtask queue until `next()` settles, for a row that is already there. */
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
    const one = () => firstRead(() => [1, 2, 3]);
    let many = one();
    for (let layer = 0; layer < 3; layer++) {
      const inner = many;
      const checked = firstRead(() => inner, { assertCanRead: () => undefined });
      const mapped = mapRows(checked, (value) => value + 1);
      many = firstRead(() => mapped, { open: async () => undefined });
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
    const result = queryStatement<MockExec, ParamRefMutator, ActivityContext, unknown>({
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
    return { rows: await result, made, rowCount };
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
      const result = queryStatement<MockExec, ParamRefMutator, ActivityContext, Row>({
        begin: () => ({ middleware: [], plan: exec, context, parent: undefined }),
        open: (run) =>
          run.openRows(
            exec,
            () => [{ id: 1 }],
            (row) => ({ id: Number(row['id']) }),
          ),
        closed: () => context.now(),
      });
      return { result, held };
    };
    const { result, held } = begin();
    await read(result);
    await new Promise((resolve) => setTimeout(resolve, 0));
    collectGarbage();

    expect(held.deref()).toBeUndefined();
    expect(result).toBeInstanceOf(AsyncIterableResult);
  });
});

describe('an iterator that leaves done out of its results', () => {
  const values = ['a', 'b'];
  const steps = () => {
    let index = 0;
    // Leaves out `done: false`. The type forbids that, but JavaScript allows it, and iterators that somebody wrote do it.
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
        firstRead(() => rowsOf(answer(steps()))),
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
      const { result } = statement({ ids: [1, 2] });
      const doubled = mapRows(result, ({ id }) => id * 2);

      expect(await read(mapRows(doubled, (id) => `#${id}`))).toEqual(['#2', '#4']);
    });

    it('maps the rows of a generator', async () => {
      const mapped = mapRows(new AsyncIterableResult(generated()), ({ id }) => id);

      expect(await read(mapped)).toEqual([1, 2]);
    });

    it('stops the statement at the row whose map throws, and reports that error', async () => {
      const failure = new Error('map failed');
      const { result, trace } = statement({ closeError: new Error('close failed') });
      const mapped = mapRows(result, ({ id }) => {
        if (id === 2) throw failure;
        return id;
      });

      await expect(read(mapped)).rejects.toBe(failure);

      expect(trace.slice(1, 4)).toEqual(['onRow 1', 'onRow 2', 'closed']);
    });

    it('ends that statement as stopped', async () => {
      const { result, trace } = statement();
      const mapped = mapRows(result, () => {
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
    const { result, trace } = statement({ ids: [1] });
    const mapped = mapRows(result, ({ id }) => id);

    await expect(result.toArray()).rejects.toMatchObject({
      ...consumedError,
      details: { consumedBy: 'anotherResult' },
    });
    await expect(collect(result)).rejects.toMatchObject(consumedError);
    expect(trace).toEqual([]);
    expect(await mapped).toEqual([1]);
  });

  it.each(readers)(
    'refuses a result that was already %s, on the first read',
    async (_name, read) => {
      const { result, trace } = statement({ ids: [1] });
      await read(result);

      await expect(mapRows(result, ({ id }) => id).toArray()).rejects.toMatchObject(consumedError);
      expect(trace.filter((event) => event === 'begin')).toHaveLength(1);
    },
  );

  it('gives a read that waited behind a failed map no row, and reads none for it', async () => {
    const { result, trace } = statement();
    const iterator = mapRows(result, () => {
      throw new Error('map failed');
    })[Symbol.asyncIterator]();

    expect(await Promise.allSettled([iterator.next(), iterator.next()])).toMatchObject([
      { status: 'rejected' },
      { status: 'fulfilled', value: done },
    ]);
    expect(trace.filter((event) => event.startsWith('onRow'))).toEqual(['onRow 1']);
  });

  it('settles overlapping reads in the order they were asked for when one fails', async () => {
    const { result } = statement({ ids: [1, 2, 3] });
    const iterator = mapRows(result, ({ id }) => {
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
    const { result, trace } = statement();
    const iterator = mapRows(result, ({ id }) => id)[Symbol.asyncIterator]();
    await iterator.next();

    await expect(iterator.throw?.(failure)).rejects.toBe(failure);

    expect(await iterator.next()).toEqual(done);
    expect(trace).toContain('ended stopped 1');
  });
});
