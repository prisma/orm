import { describe, expect, it, vi } from 'vitest';
import { AsyncIterableResult, mapRows, takeRows } from '../src/execution/async-iterable-result';
import { RowSource } from '../src/execution/row-source';
import { rowsOnFirstRead } from '../src/execution/rows-on-first-read';

const done = { done: true, value: undefined };
const row = (value: number) => ({ done: false, value });
const consumed = { code: 'RUNTIME.ITERATOR_CONSUMED' };

interface Options {
  readonly rowFailure?: Error;
  readonly returnFailure?: Error;
}

function assertRowSource<Row>(
  rows: AsyncGenerator<Row, void, unknown>,
): asserts rows is RowSource<Row> {
  if (!(RowSource in rows)) throw new Error('not a row source');
}

/** The rows 1 and 2, and a trace of how they are read. */
function source(trace: string[], { rowFailure, returnFailure }: Options = {}) {
  let next = 1;
  const rows = {
    async [RowSource]<Out>(
      map: (value: number) => Out,
      closingFailed?: (error: unknown) => void,
    ): Promise<Out[]> {
      trace.push('read whole');
      if (rowFailure) throw rowFailure;
      try {
        return [map(1), map(2)];
      } catch (error) {
        if (returnFailure) closingFailed?.(returnFailure);
        throw error;
      }
    },
    async next() {
      trace.push('next');
      if (rowFailure) throw rowFailure;
      return next > 2
        ? { done: true as const, value: undefined }
        : { done: false as const, value: next++ };
    },
    async return() {
      trace.push('returned');
      if (returnFailure) throw returnFailure;
      return { done: true as const, value: undefined };
    },
    async throw(error: unknown): Promise<never> {
      trace.push('threw');
      throw error;
    },
    [Symbol.asyncIterator]() {
      return this;
    },
    async [Symbol.asyncDispose]() {},
  };
  return new AsyncIterableResult<number>(rows);
}

interface HeldOptions extends Options {
  readonly openFailure?: Error;
  readonly rowsFailure?: Error;
  readonly closeFailure?: Error;
}

function held(options: HeldOptions = {}) {
  const trace: string[] = [];
  const result = rowsOnFirstRead(
    (name: string) => {
      trace.push(`rows of ${name}`);
      if (options.rowsFailure) throw options.rowsFailure;
      return source(trace, options);
    },
    {
      open: async () => {
        trace.push('open');
        if (options.openFailure) throw options.openFailure;
        return 'session';
      },
      close: async (name, end) => {
        const error = end.outcome === 'failed' ? `: ${(end.error as Error).message}` : '';
        trace.push(`close ${name} ${end.outcome}${error}`);
        if (options.closeFailure) throw options.closeFailure;
      },
    },
  );
  return { result, trace };
}

function lazy(options: Options = {}) {
  const trace: string[] = [];
  const result = rowsOnFirstRead(() => {
    trace.push('rows');
    return source(trace, options);
  });
  return { result, trace };
}

const iteratorOf = <Row>(rows: AsyncIterable<Row>) => {
  const iterator = rows[Symbol.asyncIterator]();
  return {
    next: () => iterator.next(),
    return: async () => iterator.return?.(),
    throw: async (error: unknown) => iterator.throw?.(error),
  };
};

const collect = async (rows: AsyncIterable<number>) => {
  const read: number[] = [];
  for await (const value of rows) read.push(value);
  return read;
};

describe('rowsOnFirstRead(rows)', () => {
  it('calls rows on the first read, in the same turn', async () => {
    const { result, trace } = lazy();
    expect(trace).toEqual([]);

    const reading = result.toArray();

    expect(trace).toEqual(['rows', 'read whole']);
    expect(await reading).toEqual([1, 2]);
  });

  it('gives a loop one row after the other', async () => {
    const { result, trace } = lazy();

    expect(await collect(result)).toEqual([1, 2]);
    expect(trace).toEqual(['rows', 'next', 'next', 'next']);
  });

  it('gives the rows of an array, awaited as a new array', async () => {
    const rows = [1, 2];

    const awaited = await rowsOnFirstRead(() => rows);

    expect(awaited).toEqual(rows);
    expect(awaited).not.toBe(rows);
    expect(await collect(rowsOnFirstRead(() => rows))).toEqual(rows);
  });

  it.each(['return', 'throw'] as const)('ends the rows of an array after %s()', async (stop) => {
    for (const result of [
      rowsOnFirstRead(() => [1, 2, 3]),
      rowsOnFirstRead((rows: number[]) => rows, { open: async () => [1, 2, 3] }),
    ]) {
      const iterator = iteratorOf(result);
      expect(await iterator.next()).toEqual(row(1));

      const stopped = iterator[stop](new Error('caller'));

      if (stop === 'return') expect(await stopped).toEqual(done);
      else await expect(stopped).rejects.toThrow('caller');
      expect(await iterator.next()).toEqual(done);
    }
  });

  it.each([
    ['awaited', (rows: AsyncIterableResult<number>) => rows.toArray()],
    ['looped over', collect],
  ])('rejects when rows throws, %s', async (_name, read) => {
    const failure = new Error('refused');
    const result = rowsOnFirstRead<number>(() => {
      throw failure;
    });

    await expect(read(result)).rejects.toBe(failure);
  });

  it('is done after rows threw into a loop', async () => {
    const open = vi.fn((): number[] => {
      throw new Error('refused');
    });
    const iterator = iteratorOf(rowsOnFirstRead(open));

    await expect(iterator.next()).rejects.toThrow('refused');

    expect(await iterator.next()).toEqual(done);
    expect(open).toHaveBeenCalledOnce();
  });

  it('never calls rows when the caller stops or throws before the first read', async () => {
    for (const stop of ['return', 'throw'] as const) {
      const { result, trace } = lazy();
      const iterator = iteratorOf(result);

      await iterator[stop](new Error('caller')).catch(() => undefined);

      expect([await iterator.next(), trace]).toEqual([done, []]);
    }
  });

  it('passes on that the caller stops or throws', async () => {
    const stopped = lazy();
    const first = iteratorOf(stopped.result);
    await first.next();
    await first.return();

    const thrown = lazy();
    const second = iteratorOf(thrown.result);
    await second.next();
    await expect(second.throw(new Error('caller'))).rejects.toThrow('caller');

    expect([stopped.trace.at(-1), thrown.trace.at(-1)]).toEqual(['returned', 'threw']);
  });

  it('lets a generator that catches the error thrown in go on, and still ends it', async () => {
    const cleaned = vi.fn();
    async function* recovering() {
      try {
        yield 1;
      } catch {
        yield 2;
      } finally {
        cleaned();
      }
    }
    const loop = rowsOnFirstRead(() => new AsyncIterableResult(recovering()))[
      Symbol.asyncIterator
    ]();
    await loop.next();

    expect(await loop.throw?.(new Error('caller failed'))).toEqual(row(2));
    expect(cleaned).not.toHaveBeenCalled();
    await loop.return?.();
    expect(cleaned).toHaveBeenCalledTimes(1);
  });

  describe('in a loop over rows whose return() throws at once', () => {
    const failure = new Error('refused');
    const custom = () => {
      const rows: AsyncGenerator<number, void, unknown> = {
        next: async () => ({ done: false, value: 1 }),
        return: () => {
          throw new Error('closing failed');
        },
        throw: (error) => Promise.reject(error),
        [Symbol.asyncIterator]() {
          return this;
        },
        async [Symbol.asyncDispose]() {},
      };
      return new AsyncIterableResult(rows);
    };

    it('gives the error of check', async () => {
      let refuses = false;
      const check = () => {
        if (refuses) throw failure;
      };
      const loop = rowsOnFirstRead(custom, { check })[Symbol.asyncIterator]();
      expect(await loop.next()).toEqual(row(1));
      refuses = true;

      await expect(loop.next()).rejects.toBe(failure);
    });

    it('gives the error of a function that maps the rows', async () => {
      const mapped = mapRows(custom(), () => {
        throw failure;
      });

      await expect(mapped[Symbol.asyncIterator]().next()).rejects.toBe(failure);
    });
  });

  it('refuses a second read, also of rows that were read already', async () => {
    const { result } = lazy();
    await result;
    await expect(collect(result)).rejects.toMatchObject(consumed);

    const read = lazy().result;
    await read;
    await expect(rowsOnFirstRead(() => read).toArray()).rejects.toMatchObject(consumed);
  });
});

describe('mapRows over rows that go on after return()', () => {
  it.each(['a map that throws', 'return()'])('reads none after %s', async (stop) => {
    const trace: string[] = [];
    const mapped = mapRows(source(trace), (value) => {
      if (stop !== 'return()') throw new Error('map failed');
      return value;
    });
    const iterator = iteratorOf(mapped);
    await iterator.next().catch(() => undefined);
    if (stop === 'return()') await iterator.return();

    expect(await iterator.next()).toEqual(done);
    expect(trace).toEqual(['next', 'returned']);
  });
});

describe('rowsOnFirstRead(rows, { check })', () => {
  /** Refuses at the given call of `check`. */
  function checked(refusedAt: number, options: Options = {}) {
    const trace: string[] = [];
    let calls = 0;
    const result = rowsOnFirstRead(
      () => {
        trace.push('rows');
        return source(trace, options);
      },
      {
        check: () => {
          trace.push('check');
          calls += 1;
          if (calls === refusedAt) throw new Error('refused');
        },
      },
    );
    return { result, trace };
  }

  it('checks before the rows, when each arrives and before a loop asks on', async () => {
    const looped = checked(0);
    expect(await collect(looped.result)).toEqual([1, 2]);
    expect(looped.trace).toEqual([
      ...['check', 'rows', 'next', 'check'],
      ...['check', 'next', 'check'],
      ...['check', 'next'],
    ]);

    const awaited = checked(0);
    expect(await awaited.result).toEqual([1, 2]);
    expect(awaited.trace).toEqual(['check', 'rows', 'read whole', 'check', 'check']);
  });

  it.each([
    ['before the rows', 1, ['check']],
    ['when a row arrives', 2, ['check', 'rows', 'next', 'check', 'returned']],
    ['before the next row', 3, ['check', 'rows', 'next', 'check', 'check', 'returned']],
  ])('ends the reading when it refuses %s', async (_when, refusedAt, expected) => {
    const { result, trace } = checked(refusedAt, { returnFailure: new Error('not closed') });
    const iterator = iteratorOf(result);
    const read = async () => {
      while (!(await iterator.next()).done);
    };

    await expect(read()).rejects.toThrow('refused');

    expect(await iterator.next()).toEqual(done);
    expect(trace).toEqual(expected);
  });

  it('checks again before a read that waited behind another one', async () => {
    const { result, trace } = checked(3);
    const iterator = iteratorOf(result);

    const [first, second] = await Promise.allSettled([iterator.next(), iterator.next()]);

    expect(first).toEqual({ status: 'fulfilled', value: row(1) });
    expect(second).toMatchObject({ status: 'rejected', reason: { message: 'refused' } });
    expect(trace).toEqual(['check', 'rows', 'next', 'check', 'check', 'returned']);
  });

  it('ends the rows beneath as stopped wherever it refuses', async () => {
    for (const refusedAt of [2, 3]) {
      const beneath = held();
      let calls = 0;
      const checked = rowsOnFirstRead(() => beneath.result, {
        check: () => {
          calls += 1;
          if (calls === refusedAt) throw new Error('refused');
        },
      });

      await expect(collect(checked)).rejects.toThrow('refused');

      expect(beneath.trace.at(-1)).toBe('close session stopped');
    }
  });

  it('is done after the rows beneath refused the first read, and checks no more', async () => {
    const check = vi.fn();
    const refusing = rowsOnFirstRead<number>(() => {
      throw new Error('refused beneath');
    });
    const iterator = iteratorOf(rowsOnFirstRead(() => refusing, { check }));
    await expect(iterator.next()).rejects.toThrow('refused beneath');
    check.mockClear();

    expect(await iterator.next()).toEqual(done);
    expect(check).not.toHaveBeenCalled();
  });

  it('refuses awaited rows, before the rows and when one arrives', async () => {
    const before = checked(1);
    await expect(before.result.toArray()).rejects.toThrow('refused');
    expect(before.trace).toEqual(['check']);

    await expect(checked(3).result.toArray()).rejects.toThrow('refused');
  });

  it('checks nothing once the caller has stopped', async () => {
    const { result, trace } = checked(3);
    const iterator = iteratorOf(result);
    await iterator.next();
    await iterator.return();

    expect(await iterator.next()).toEqual(done);
    expect(trace).toEqual(['check', 'rows', 'next', 'check', 'returned']);
  });
});

describe('rowsOnFirstRead(rows, { open, close })', () => {
  it.each([
    ['awaited', (rows: AsyncIterableResult<number>) => rows.toArray(), ['read whole']],
    ['looped over', collect, ['next', 'next', 'next']],
  ])('opens first and closes after the last row, %s', async (_name, read, reads) => {
    const { result, trace } = held();
    expect(trace).toEqual([]);

    expect(await read(result)).toEqual([1, 2]);

    expect(trace).toEqual(['open', 'rows of session', ...reads, 'close session succeeded']);
  });

  describe.each([
    ['awaited', (rows: AsyncIterableResult<number>) => rows.toArray()],
    ['looped over', collect],
  ])('%s', (_name, read) => {
    it('closes nothing when open rejects', async () => {
      const { result, trace } = held({ openFailure: new Error('not opened') });

      await expect(read(result)).rejects.toThrow('not opened');
      expect(trace).toEqual(['open']);
    });

    it.each([
      ['rows throws', { rowsFailure: new Error('failed') }],
      ['reading fails', { rowFailure: new Error('failed') }],
    ])(
      'tells close when %s, and keeps that error when closing fails too',
      async (_case, failure) => {
        const { result, trace } = held({ ...failure, closeFailure: new Error('close') });

        await expect(read(result)).rejects.toThrow('failed');
        expect(trace.filter((event) => event.startsWith('close'))).toEqual([
          'close session failed: failed',
        ]);
      },
    );

    it('rejects with what close rejects with after the last row', async () => {
      const { result } = held({ closeFailure: new Error('close') });

      await expect(read(result)).rejects.toThrow('close');
    });

    it('closes as when a loop stops when a mapping throws, and keeps its error', async () => {
      for (const closeFailure of [undefined, new Error('close')]) {
        const { result, trace } = held(closeFailure ? { closeFailure } : {});
        const mapped = mapRows(result, (value) => {
          if (value === 2) throw new Error('mapping');
          return value;
        });

        await expect(read(mapped)).rejects.toThrow('mapping');
        expect(trace.filter((event) => event.startsWith('close'))).toEqual([
          'close session stopped',
        ]);
      }
    });

    it('tells close when a mapping throws and ending the rows fails too, through every layer', async () => {
      const { result, trace } = held({ returnFailure: new Error('ending') });
      const ends: string[] = [];
      const checked = rowsOnFirstRead(() => result, { check() {} });
      const outer = rowsOnFirstRead(() => rowsOnFirstRead(() => checked), {
        open: async () => undefined,
        close: async (_nothing, end) => {
          ends.push(end.outcome === 'failed' ? (end.error as Error).message : end.outcome);
        },
      });
      const mapped = mapRows(outer, () => {
        throw new Error('mapping');
      });

      await expect(read(mapped)).rejects.toThrow('mapping');
      expect(trace.at(-1)).toBe('close session failed: ending');
      expect(ends).toEqual(['ending']);
    });
  });

  it('opens and closes nothing when the caller stops before the first read', async () => {
    for (const stop of ['return', 'throw'] as const) {
      const { result, trace } = held();
      const iterator = iteratorOf(result);

      await iterator[stop](new Error('caller')).catch(() => undefined);

      expect([await iterator.next(), trace]).toEqual([done, []]);
    }
  });

  it('answers overlapping calls in order, opens once and closes once', async () => {
    const { result, trace } = held();
    const iterator = iteratorOf(result);

    expect(
      await Promise.all([iterator.next(), iterator.next(), iterator.next(), iterator.return()]),
    ).toEqual([row(1), row(2), done, done]);
    expect(trace).toEqual([
      'open',
      'rows of session',
      'next',
      'next',
      'next',
      'close session succeeded',
    ]);
  });

  it.each(['return', 'throw'] as const)(
    'closes after a reading of every row and not before, when %s() comes during it',
    async (stop) => {
      const { result, trace } = held();
      const rows = takeRows(result);
      assertRowSource(rows);

      const reading = rows[RowSource]((value) => value);
      const stopping = rows[stop](new Error('caller')).catch(() => done);

      expect([await reading, await stopping]).toEqual([[1, 2], done]);
      expect(trace).toEqual(['open', 'rows of session', 'read whole', 'close session succeeded']);
    },
  );

  it('ends the rows before it closes when the caller stops, once', async () => {
    const { result, trace } = held();
    const iterator = iteratorOf(result);

    expect(await Promise.all([iterator.next(), iterator.return(), iterator.return()])).toEqual([
      row(1),
      done,
      done,
    ]);
    expect(await iterator.next()).toEqual(done);
    expect(trace.slice(2)).toEqual(['next', 'returned', 'close session stopped']);
  });

  it('reports an error from ending the rows, and tells close', async () => {
    const { result, trace } = held({ returnFailure: new Error('ending') });
    const iterator = iteratorOf(result);
    await iterator.next();

    await expect(iterator.return()).rejects.toThrow('ending');
    expect(trace.at(-1)).toBe('close session failed: ending');
  });

  it('passes on an error that the caller throws in, and tells close', async () => {
    const { result, trace } = held({ closeFailure: new Error('close') });
    const iterator = iteratorOf(result);
    await iterator.next();

    await expect(iterator.throw(new Error('caller'))).rejects.toThrow('caller');
    expect(await iterator.next()).toEqual(done);
    expect(trace.slice(3)).toEqual(['threw', 'close session failed: caller']);
  });

  describe('over rows that somebody else wrote', () => {
    const failure = new Error('caller failed');

    function custom(members: Partial<AsyncGenerator<number, void, unknown>>) {
      const close = vi.fn(async () => {});
      const rows: AsyncGenerator<number, void, unknown> = {
        next: async () => ({ done: false, value: 1 }),
        return: async () => ({ done: true, value: undefined }),
        throw: (error) => Promise.reject(error),
        [Symbol.asyncIterator]() {
          return this;
        },
        async [Symbol.asyncDispose]() {},
        ...members,
      };
      return {
        close,
        result: rowsOnFirstRead(() => new AsyncIterableResult(rows), {
          open: async () => 'session',
          close,
        }),
      };
    }

    it('ends a generator that catches the error thrown in and goes on', async () => {
      const cleaned = vi.fn();
      const close = vi.fn(async () => {});
      async function* recovering() {
        try {
          yield 1;
        } catch {
          yield 2;
        } finally {
          cleaned();
        }
      }
      const loop = rowsOnFirstRead(() => new AsyncIterableResult(recovering()), {
        open: async () => 'session',
        close,
      })[Symbol.asyncIterator]();
      await loop.next();

      await expect(loop.throw?.(failure)).rejects.toBe(failure);

      expect(cleaned).toHaveBeenCalledTimes(1);
      expect(close.mock.calls).toEqual([['session', { outcome: 'failed', error: failure }]]);
      expect(cleaned.mock.invocationCallOrder[0]).toBeLessThan(
        close.mock.invocationCallOrder[0] ?? 0,
      );
    });

    it.each([1, 2])('closes when next() throws at call %i', async (failing) => {
      let calls = 0;
      const { result, close } = custom({
        next: () => {
          calls += 1;
          if (calls === failing) throw failure;
          return Promise.resolve({ done: false, value: calls });
        },
      });
      const loop = result[Symbol.asyncIterator]();
      for (let call = 1; call < failing; call++) await loop.next();

      await expect(loop.next()).rejects.toBe(failure);

      expect(close.mock.calls).toEqual([['session', { outcome: 'failed', error: failure }]]);
    });

    it('keeps the error of a mapping function when return() throws', async () => {
      const closing = new Error('closing failed');
      const { result, close } = custom({
        return: () => {
          throw closing;
        },
      });
      const mapped = mapRows(result, () => {
        throw failure;
      });

      await expect(mapped.toArray()).rejects.toBe(failure);

      expect(close.mock.calls).toEqual([['session', { outcome: 'failed', error: closing }]]);
    });
  });

  it('needs no close', async () => {
    const result = rowsOnFirstRead((rows: number[]) => rows, { open: async () => [1, 2] });

    expect(await result).toEqual([1, 2]);
  });
});
