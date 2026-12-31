import { describe, expect, it, vi } from 'vitest';
import { AsyncIterableResult, mapRows } from '../src/execution/async-iterable-result';
import { collect } from './statement-fixtures';

async function* generated(): AsyncGenerator<number, void, unknown> {
  yield 1;
  yield 2;
}

const readers: ReadonlyArray<
  readonly [string, (rows: AsyncIterableResult<number>) => PromiseLike<number[]>]
> = [
  ['awaited', (rows) => rows],
  ['looped over', (rows) => collect(rows)],
  ['read through mapRows', (rows) => mapRows(rows, (value) => value)],
  ['read through a layer', (rows) => new AsyncIterableResult(() => rows)],
];

describe.each(readers)('a class that extends the result, %s,', (_name, read) => {
  class Counted extends AsyncIterableResult<number> {
    rows = 0;
    reader = 'mine';
    getRows = 'mine';
    take(count: number): number {
      return count;
    }
  }

  it.each([
    ['a generator', () => new Counted(generated())],
    ['a function', () => new Counted(() => [1, 2])],
  ])(
    'may have members of any name that release 8.0 left free, made from %s',
    async (_from, make) => {
      const result = make();

      expect(await read(result)).toEqual([1, 2]);
      expect({ rows: result.rows, taken: result.take(3) }).toEqual({ rows: 0, taken: 3 });
    },
  );

  it('gives its rows through a Proxy', async () => {
    const result = new Proxy(new AsyncIterableResult(() => [1, 2]), {});

    expect(await read(result)).toEqual([1, 2]);
  });
});

it('a result has only the members that release 8.0 had', () => {
  const own = Object.keys(new AsyncIterableResult(generated()));
  const inherited = Object.getOwnPropertyNames(AsyncIterableResult.prototype);

  expect({ own: own.sort(), inherited: inherited.sort() }).toEqual({
    own: ['bufferedArrayPromise', 'consumedBy', 'generator'],
    inherited: ['constructor', 'first', 'firstOrThrow', 'then', 'toArray'],
  });
});

describe('an iterator that gives something else than a result, in a loop', () => {
  const failingDone = {
    get done(): boolean {
      throw new Error('done failed');
    },
  };

  it.each([
    ['nothing', () => undefined],
    ['a promise of nothing', async () => undefined],
    ['a result whose done throws', () => failingDone],
    ['a promise of a result whose done throws', async () => failingDone],
  ])('closes once what was opened: %s', async (_what, next) => {
    const close = vi.fn(async () => {});
    const rows = { [Symbol.asyncIterator]: () => ({ next }) } as never;

    await expect(
      collect(new AsyncIterableResult(async () => ({ rows: () => rows, close }))),
    ).rejects.toThrow();
    expect(close.mock.calls).toEqual([[{ outcome: 'failed', error: expect.any(Error) }]]);
  });
});
