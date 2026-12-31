import { Readable } from 'node:stream';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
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

/** Has the two methods of the cursor of the MongoDB driver: `next()` gives a document, and not a result of an iterator. */
function cursorOf<Document>(documents: readonly Document[]) {
  const left = [...documents];
  return {
    next: async () => left.shift() ?? null,
    async *[Symbol.asyncIterator]() {
      yield* left;
    },
  };
}

function* promises() {
  yield Promise.resolve(1);
  yield Promise.resolve(2);
}

const sources: ReadonlyArray<readonly [string, () => unknown]> = [
  ['a Node.js stream', () => Readable.from([1, 2])],
  ['an array', () => [1, 2]],
  ['an array of promises', () => [Promise.resolve(1), Promise.resolve(2)]],
  ['a generator of promises', promises],
  ['a cursor of the MongoDB driver', () => cursorOf([1, 2])],
  ['an iterator that ends with done: 1', endingWithOne],
];

type Read = (rows: AsyncIterableResult<number>) => PromiseLike<number[]>;

const readers: ReadonlyArray<readonly [string, Read]> = [
  ['awaited', (rows) => rows],
  ['looped over', (rows) => collect(rows)],
  ['awaited through a layer', (rows) => new AsyncIterableResult(() => rows)],
  ['looped over through a layer', (rows) => collect(new AsyncIterableResult(() => rows))],
];

describe.each(sources)('%s', (_source, make) => {
  it('is awaited in place of a generator, as in release 8.0', async () => {
    expect(await new AsyncIterableResult<number>(untyped(make()))).toEqual([1, 2]);
    expect(await AsyncIterableResult.fromGenerator<number>(untyped(make()))).toEqual([1, 2]);
  });

  it.each(readers)('is read in place of a result given to mapRows, %s', async (_how, read) => {
    const doubled = mapRows<number, number>(untyped(make()), (value) => value * 2);

    expect(await read(doubled)).toEqual([2, 4]);
  });
});

it.each(readers)('an iterator that ends with done: 1 ends the rows, %s', async (_how, read) => {
  expect(await read(new AsyncIterableResult<number>(untyped(endingWithOne())))).toEqual([1, 2]);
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

describe('a function that gives a list of promises', () => {
  const lists: ReadonlyArray<readonly [string, () => unknown]> = [
    ['an array', () => [...promises()]],
    ['a synchronous generator', promises],
  ];

  describe.each(lists)('%s', (_list, make) => {
    it.each(readers)('gives what they give, %s', async (_how, read) => {
      expect(await read(new AsyncIterableResult<number>(() => untyped(make())))).toEqual([1, 2]);
    });
  });

  it.each(readers)('rejects when one of them does, %s', async (_how, read) => {
    const failure = new Error('row failed');
    const rows = new AsyncIterableResult<number>(() =>
      untyped([Promise.resolve(1), Promise.reject(failure)]),
    );

    await expect(read(rows)).rejects.toBe(failure);
  });
});

it('closes a synchronous generator when a loop stops early', async () => {
  const closed = vi.fn();
  function* rows() {
    try {
      yield 1;
      yield 2;
    } finally {
      closed();
    }
  }
  for await (const _row of new AsyncIterableResult<number>(() => untyped(rows()))) break;

  expect(closed).toHaveBeenCalledTimes(1);
});

it('documents of a cursor with a field done are rows', async () => {
  const documents = [{ done: true }, { done: false }];

  expect(await new AsyncIterableResult<unknown>(untyped(cursorOf(documents)))).toEqual(documents);
  expect(await mapRows<unknown, unknown>(untyped(cursorOf(documents)), (row) => row)).toEqual(
    documents,
  );
});

it.each([
  ['promises', () => [...promises()]],
  ['promises of another realm', () => [runInNewContext('Promise.resolve(1)')]],
])('a caller that throws an error into a list of %s gets that error', async (_what, list) => {
  const thrown = new Error('thrown in');
  const rows = new AsyncIterableResult<number>(() => untyped(list()))[Symbol.asyncIterator]();

  expect(await rows.next()).toEqual({ done: false, value: 1 });
  await expect(rows.throw?.(thrown)).rejects.toBe(thrown);
});

describe('a generator that somebody changed is read as in release 8.0', () => {
  async function* generated(values: readonly string[]) {
    yield* values;
  }

  const forms: ReadonlyArray<
    readonly [
      string,
      (generator: AsyncGenerator<string, void, unknown>) => AsyncIterableResult<string>,
    ]
  > = [
    ['the constructor', (generator) => new AsyncIterableResult(generator)],
    ['fromGenerator', (generator) => AsyncIterableResult.fromGenerator(generator)],
  ];

  describe.each(forms)('%s', (_form, make) => {
    it('a loop gets the generator itself', () => {
      const generator = generated(['row']);

      expect(make(generator)[Symbol.asyncIterator]()).toBe(generator);
    });

    it('its [Symbol.asyncIterator] is used by await, and not by a layer', async () => {
      const masked = () =>
        Object.assign(generated(['secret']), { [Symbol.asyncIterator]: () => generated(['***']) });

      expect(await make(masked())).toEqual(['***']);
      expect(await mapRows(make(masked()), (row) => row)).toEqual(['secret']);
    });

    it('its next() is used by a loop and by a layer, also when a Proxy masks there', async () => {
      const masked = () => {
        const generator = generated(['secret']);
        const next = async () => {
          const row = await generator.next();
          return row.done ? row : { done: false, value: '***' };
        };
        return new Proxy(generator, {
          get(target, key) {
            if (key === 'next') return next;
            const member = Reflect.get(target, key, target);
            return typeof member === 'function' ? member.bind(target) : member;
          },
        });
      };

      expect(await mapRows(make(masked()), (row) => row)).toEqual(['***']);
      expect(await collect(make(masked()))).toEqual(['***']);
    });

    it.each([
      [
        'throws',
        () => {
          throw new TypeError('replacement failed');
        },
      ],
      ['returns undefined', () => undefined],
      ['is null', null],
    ])('await rejects when its [Symbol.asyncIterator] %s', async (_what, replacement) => {
      const generator = Object.assign(generated(['secret']), {
        [Symbol.asyncIterator]: replacement,
      });

      await expect(make(untyped(generator)).toArray()).rejects.toThrow(TypeError);
    });
  });
});
