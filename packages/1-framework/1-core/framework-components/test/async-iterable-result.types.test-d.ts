import type { FutureCase } from '@internal/utils/types';
import { expectTypeOf, test } from 'vitest';
import { AsyncIterableResult } from '../src/execution/async-iterable-result';
import type { RowsEnd } from '../src/execution/first-read-rows';

interface Session {
  query(): AsyncIterableResult<number>;
  release(): Promise<void>;
}
declare const open: () => Promise<Session>;
declare const load: () => Promise<readonly number[]>;
declare const query: () => AsyncIterableResult<number>;
declare const generate: () => AsyncGenerator<number, void, unknown>;

test('the forms that give rows', () => {
  expectTypeOf(new AsyncIterableResult(() => query())).toEqualTypeOf<AsyncIterableResult<number>>();
  expectTypeOf(new AsyncIterableResult(() => [1])).toEqualTypeOf<AsyncIterableResult<number>>();
  expectTypeOf(
    new AsyncIterableResult(async () => ({ rows: await load(), close: undefined })),
  ).toEqualTypeOf<AsyncIterableResult<number>>();
  expectTypeOf(
    new AsyncIterableResult(async () => {
      const session = await open();
      return { rows: () => session.query(), close: () => session.release() };
    }),
  ).toEqualTypeOf<AsyncIterableResult<number>>();
  expectTypeOf(
    new AsyncIterableResult(() => ({ rows: () => query(), close: async () => {} })),
  ).toEqualTypeOf<AsyncIterableResult<number>>();
  expectTypeOf(
    new AsyncIterableResult(() => ({ rows: () => query(), assertCanRead: () => {} })),
  ).toEqualTypeOf<AsyncIterableResult<number>>();
  expectTypeOf(AsyncIterableResult.fromGenerator(generate())).toEqualTypeOf<
    AsyncIterableResult<number>
  >();
});

test('mistakes that would lose something are refused', () => {
  // @ts-expect-error - close is missing
  new AsyncIterableResult(async () => ({ rows: () => query() }));
  // @ts-expect-error - close is misspelt
  new AsyncIterableResult(async () => ({ rows: () => query(), closed: async () => {} }));
  // @ts-expect-error - the promise would read all rows first
  new AsyncIterableResult(async () => query());
  // @ts-expect-error - a promise of an array
  new AsyncIterableResult(async () => load());
  // @ts-expect-error - rows is not a function
  new AsyncIterableResult(async () => ({ rows: query(), close: async () => {} }));
  // @ts-expect-error - when the query fails, nobody gets the close
  new AsyncIterableResult(async () => ({ rows: await load(), close: async () => {} }));
  // @ts-expect-error - a generator goes to AsyncIterableResult.fromGenerator
  new AsyncIterableResult(generate);
  // @ts-expect-error - an object with assertCanRead can't come in a promise
  new AsyncIterableResult(async () => ({ rows: () => query(), assertCanRead: () => {} }));
});

test('what release 8.0 allowed still has its types', () => {
  expectTypeOf(new AsyncIterableResult(generate())).toEqualTypeOf<AsyncIterableResult<number>>();
  expectTypeOf<ConstructorParameters<typeof AsyncIterableResult<number>>>().toEqualTypeOf<
    [generator: AsyncGenerator<number, void, unknown>]
  >();
  class Counted extends AsyncIterableResult<number> {
    constructor(generator: AsyncGenerator<number, void, unknown>) {
      super(generator);
    }
  }
  expectTypeOf(new Counted(generate())).toExtend<AsyncIterableResult<number>>();
});

test('close gets an outcome that a later release may add to', () => {
  const close = async (end: RowsEnd) => {
    expectTypeOf(end.outcome).toEqualTypeOf<'succeeded' | 'stopped' | 'failed' | FutureCase>();
    // @ts-expect-error - a query that succeeded or was stopped has no error
    void end.error;
    switch (end.outcome) {
      case 'succeeded':
      case 'stopped':
        return;
      case 'failed':
        expectTypeOf(end.error).toEqualTypeOf<unknown>();
        return;
      default:
        expectTypeOf(end).toEqualTypeOf<{ readonly outcome: FutureCase }>();
    }
  };
  new AsyncIterableResult(async () => ({ rows: () => [1], close }));
});
