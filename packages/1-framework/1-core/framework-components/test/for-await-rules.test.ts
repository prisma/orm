import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { AsyncIterableResult, mapRows } from '../src/execution/async-iterable-result';
import { queryStatement } from '../src/execution/query-statement';
import type { ActivityContext, ParamRefMutator } from '../src/execution/runtime-middleware';
import {
  collect,
  contextFields,
  exec,
  type MockExec,
  queryStatement as streamed,
} from './statement-fixtures';

/** The types refuse these sources, but JavaScript and mocks don't see the types. */
function untyped<T>(source: unknown): T {
  return source as T;
}

/** Throws when it is read after its end, so that a missed end fails and doesn't read for ever. */
function endingWithOne(): AsyncIterable<number> {
  let calls = 0;
  const iterator = {
    next: async () => {
      calls += 1;
      if (calls > 3) throw new Error('read after the end');
      return calls === 3 ? { done: 1, value: undefined } : { done: false, value: calls };
    },
    [Symbol.asyncIterator]: () => iterator,
  };
  return untyped(iterator);
}

const sources: ReadonlyArray<readonly [string, () => unknown]> = [
  ['a Node.js stream', () => Readable.from([1, 2])],
  ['an array', () => [1, 2]],
  ['an array of promises', () => [Promise.resolve(1), Promise.resolve(2)]],
  ['an iterator that ends with done: 1', endingWithOne],
];

type Read = (rows: AsyncIterableResult<number>) => PromiseLike<number[]>;

const readers: ReadonlyArray<readonly [string, Read]> = [
  ['awaited', (rows) => rows],
  ['looped over', (rows) => collect(rows)],
  ['awaited through a layer', (rows) => new AsyncIterableResult(() => rows)],
  ['looped over through a layer', (rows) => collect(new AsyncIterableResult(() => rows))],
];

describe.each(sources)('%s is read as for await reads it', (_source, make) => {
  it.each(readers)('in place of a generator, %s', async (_how, read) => {
    expect(await read(new AsyncIterableResult<number>(untyped(make())))).toEqual([1, 2]);
    expect(await read(AsyncIterableResult.fromGenerator<number>(untyped(make())))).toEqual([1, 2]);
  });

  it.each(readers)('in place of a result given to mapRows, %s', async (_how, read) => {
    const doubled = mapRows<number, number>(untyped(make()), (value) => value * 2);

    expect(await read(doubled)).toEqual([2, 4]);
  });
});

describe('a driver whose iterator ends with done: 1', () => {
  const statement = () =>
    queryStatement<MockExec, ParamRefMutator, ActivityContext, number>({
      begin: () => ({
        middleware: [],
        plan: exec,
        context: contextFields(),
        parent: undefined,
      }),
      open: (run) => run.openRows(exec, endingWithOne, (row) => Number(row)),
    });

  it.each(readers)('ends the rows of queryStatement, %s', async (_how, read) => {
    expect(await read(statement())).toEqual([1, 2]);
  });

  it('ends the rows of streamStatement', async () => {
    expect(await collect(streamed([], endingWithOne))).toEqual([1, 2]);
  });
});

it.each(readers)(
  'steps of a runtime that end with done: 1 end the rows, %s',
  async (_how, read) => {
    const iterator = endingWithOne()[Symbol.asyncIterator]();
    const rows = queryStatement<MockExec, ParamRefMutator, ActivityContext, number>({
      begin: () => ({ middleware: [], plan: exec, context: contextFields(), parent: undefined }),
      open: async () => untyped({ next: () => iterator.next(), close: async () => {} }),
    });

    expect(await read(rows)).toEqual([1, 2]);
  },
);

describe('a source that has no next()', () => {
  it('is not touched before the first read', async () => {
    let asked = 0;
    const source = {
      async *[Symbol.asyncIterator]() {
        asked += 1;
        yield 1;
      },
    };
    const counting = {
      [Symbol.asyncIterator]: () => {
        asked += 1;
        return source[Symbol.asyncIterator]();
      },
    };
    const result = new AsyncIterableResult<number>(untyped(counting));

    expect(asked).toBe(0);
    expect(await result).toEqual([1]);
  });

  it('is closed when a loop stops', async () => {
    const stream = Readable.from([1, 2]);
    for await (const _row of new AsyncIterableResult<number>(untyped(stream))) break;

    expect(stream.destroyed).toBe(true);
  });
});
