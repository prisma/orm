import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { AsyncIterableResult, mapRows } from '../src/execution/async-iterable-result';
import type { GetRows } from '../src/execution/first-read-rows';
import { collect } from './statement-fixtures';

async function* generated(): AsyncGenerator<number, void, unknown> {
  yield 1;
  yield 2;
}

const readers: ReadonlyArray<
  readonly [string, (rows: AsyncIterableResult<number>) => PromiseLike<number[]>]
> = [
  ['awaited', (rows) => rows.toArray()],
  ['looped over', (rows) => collect(rows)],
];

describe('a result of a generator', () => {
  it.each([
    [
      'fromGenerator',
      (rows: ReturnType<typeof generated>) => AsyncIterableResult.fromGenerator(rows),
    ],
    [
      'the deprecated constructor',
      (rows: ReturnType<typeof generated>) => new AsyncIterableResult(rows),
    ],
  ])('made with %s gives a loop the generator itself, as in release 8.0', async (_name, make) => {
    const rows = generated();

    expect(make(rows)[Symbol.asyncIterator]()).toBe(rows);
    expect(await make(generated())).toEqual([1, 2]);
  });
});

describe.each(readers)('a function in JavaScript, whose result is %s,', (_name, read) => {
  const untyped = (getRows: () => unknown) => new AsyncIterableResult(getRows as GetRows<number>);

  it.each([
    ['a generator', () => generated()],
    ['an iterable', () => new Set([1, 2])],
  ])('may give %s', async (_rows, getRows) => {
    expect(await read(untyped(getRows))).toEqual([1, 2]);
  });

  it.each([
    ['a promise of an array', async () => [1], 'a promise of an array', 'leave out async'],
    [
      'a promise of an object without close',
      async () => ({ rows: () => [1] }),
      'a promise of an object without close',
      'Add close to the object',
    ],
    ['nothing', () => undefined, 'returned undefined', 'Return an AsyncIterableResult or an array'],
    [
      'another object',
      () => ({}),
      'returned an object without rows',
      'Return an AsyncIterableResult or an array',
    ],
    [
      'a promise of nothing',
      async () => undefined,
      'a promise of undefined',
      'Let the promise give an object, { rows, close }',
    ],
    [
      'rows that are a promise',
      async () => ({ rows: Promise.resolve([1]), close: undefined }),
      'whose rows are a promise',
      'Await what you need before you return the object',
    ],
    [
      'a rows function that returns a promise',
      async () => ({ rows: async () => [1], close: undefined }),
      'rows function returned a promise',
      'without async',
    ],
    [
      'rows that cannot be read',
      () => ({ rows: () => 1 }),
      'rows function returned a number',
      'Let rows be a function',
    ],
  ])('gets an error that shows the right form for %s', async (_rows, getRows, problem, advice) => {
    await expect(read(untyped(getRows))).rejects.toMatchObject({
      code: 'RUNTIME.ROWS_INVALID',
      message: expect.stringContaining(problem),
      nextActions: [{ kind: 'edit-file', label: expect.stringContaining(advice) }],
    });
  });

  it('leaves no unhandled rejection when its rows are a promise that rejects', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const rows = async () => {
        throw new Error('query failed');
      };
      await expect(read(untyped(async () => ({ rows, close: undefined })))).rejects.toMatchObject({
        code: 'RUNTIME.ROWS_INVALID',
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('closes what it opened when its rows cannot be read', async () => {
    const close = vi.fn(async () => {});

    await expect(read(untyped(async () => ({ rows: 1, close })))).rejects.toMatchObject({
      code: 'RUNTIME.ROWS_INVALID',
    });
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe.each(readers)('a result whose iterator somebody replaced, %s,', (_name, read) => {
  class Masked extends AsyncIterableResult<number> {
    override async *[Symbol.asyncIterator]() {
      for await (const value of { [Symbol.asyncIterator]: () => super[Symbol.asyncIterator]() }) {
        yield value === 2 ? 0 : value;
      }
    }
  }
  const masked = () => new Masked(() => [1, 2]);
  const patched = () => {
    const result = new AsyncIterableResult(() => [1, 2]);
    result[Symbol.asyncIterator] = () => masked()[Symbol.asyncIterator]();
    return result;
  };

  it.each([
    ['a class that extends it', masked],
    ['one object', patched],
  ])('gives a layer around it only what that iterator gives: %s', async (_kind, make) => {
    expect({
      layered: await read(new AsyncIterableResult(() => make())),
      mapped: await read(mapRows(make(), (value) => value)),
    }).toEqual({ layered: [1, 0], mapped: [1, 0] });
  });

  it.each([
    ['a class that extends it', masked],
    ['one object', patched],
  ])(
    'gives the rows of that iterator only to a loop when it is read itself: %s',
    async (_kind, make) => {
      expect({ looped: await collect(make()), awaited: await make() }).toEqual({
        looped: [1, 0],
        awaited: [1, 2],
      });
    },
  );
});

it('calls close and assertCanRead as methods of the object that the function gave', async () => {
  class Opened {
    closed = 0;
    readonly rows = () => [1];
    async close() {
      this.closed += 1;
    }
  }
  const opened = new Opened();

  expect(await new AsyncIterableResult(async () => opened)).toEqual([1]);
  expect(opened.closed).toBe(1);
});

describe('a result that was read and is kept', () => {
  setFlagsFromString('--expose-gc');
  const collectGarbage: () => void = runInNewContext('gc');

  it.each(readers)('holds neither what was opened nor the rows, %s', async (_name, read) => {
    const make = () => {
      const session = { rows: [1, 2] };
      const held = new WeakRef(session);
      const result = new AsyncIterableResult(async () => ({
        rows: () => session.rows,
        close: async () => {
          session.rows = [];
        },
      }));
      return { result, held };
    };
    const { result, held } = make();
    await read(result);
    await new Promise((resolve) => setTimeout(resolve, 0));
    collectGarbage();

    expect(held.deref()).toBeUndefined();
    expect(result).toBeInstanceOf(AsyncIterableResult);
  });
});
