import { invariant } from '@internal/utils/assertions';
import { blindCast } from '@internal/utils/casts';
import { FirstReadRows, type GetRows, isPromise } from './first-read-rows';
import {
  ArrayRows,
  CallerIterator,
  IteratorRows,
  iteratorConsumedError,
  MappedRows,
  type RowConsumer,
  RowsReader,
  sameRow,
} from './rows-reader';
import { runtimeError } from './runtime-error';

async function* failWith<Row>(error: unknown): AsyncGenerator<Row, void, unknown> {
  yield* await Promise.reject<readonly Row[]>(error);
}

/** Makes a result from a `RowsReader`. Internal, because that class isn't exported. */
export let resultOf: <Row>(rows: RowsReader<Row>) => AsyncIterableResult<Row>;

let takeOwnRows: <Row>(result: AsyncIterableResult<Row>, consumer: RowConsumer) => RowsReader<Row>;

async function* eachRowOf<Row>(rows: Iterable<Row, void>): AsyncGenerator<Row, void, unknown> {
  // Not `yield*`, which replaces an error that the caller throws in when `rows` has no `throw()`.
  for await (const row of rows) yield row;
}

/** Takes the rows out of `result` and marks it as read. Throws when it was read before. When the result has its own `[Symbol.asyncIterator]`, assigned or from a class that extends `AsyncIterableResult`, the rows are read through that iterator, because it may hide or change values. */
export function takeRows<Row>(result: AsyncIterableResult<Row>): RowsReader<Row> {
  if (result[Symbol.asyncIterator] === AsyncIterableResult.prototype[Symbol.asyncIterator]) {
    return takeOwnRows(result, 'anotherResult');
  }
  // The types don't stop a mock that gives an array.
  return new IteratorRows(
    isAsyncIterable<Row>(result) ? result[Symbol.asyncIterator]() : eachRowOf<Row>(result),
  );
}

/** Reads what somebody gave to a result in place of its rows by a real `for await`, as release 8.0 did, because no look at the members of an object can prove that calling its `next()` gives the same. */
async function readByForAwait<Row>(source: AsyncIterable<Row, void>): Promise<Row[]> {
  const read: Row[] = [];
  for await (const row of source) read.push(row);
  return read;
}

function isIterable<Row>(rows: object): rows is Iterable<Row, void> {
  return Symbol.iterator in rows;
}

function isAsyncIterable<Row>(
  rows: object,
): rows is { [Symbol.asyncIterator](): AsyncIterator<Row, void> } {
  return Symbol.asyncIterator in rows;
}

/** Callers have to try this before they test for a promise: a result of another loaded copy of this package has a `then`, and awaiting it would read all rows. Such a result is read by its public iterator. */
function readerOf<Row>(rows: unknown): RowsReader<Row> | undefined {
  if (typeof rows !== 'object' || rows === null) return undefined;
  if (rows instanceof AsyncIterableResult) return takeRows<Row>(rows);
  if (isAsyncIterable<Row>(rows)) return new IteratorRows(rows[Symbol.asyncIterator]());
  if (isIterable<Row>(rows)) {
    // The types refuse a list of promises, but a mock beneath the ORM may give one. Only its first row is tested, because a test of each would slow down every list.
    return Array.isArray(rows) && !isPromise(rows[0])
      ? new ArrayRows<Row>(rows)
      : new IteratorRows(eachRowOf<Row>(rows));
  }
  return undefined;
}

/**
 * The rows of a query. `await` gives all of them, and a loop with `for await` one after the other. The rows can be read once.
 *
 * To make one, pass a function that gets the rows. It runs when somebody first reads the result, once, and never if nobody does. When it throws, that read rejects. The function returns one of these:
 *
 * ```ts
 * // The rows of another result, or an array.
 * new AsyncIterableResult(() => runtime.query(plan));
 *
 * // Rows that are there only after a wait.
 * new AsyncIterableResult(async () => ({ rows: await load(), close: undefined }));
 *
 * // Rows for which something is opened, and closed when they have been read.
 * new AsyncIterableResult(async () => {
 *   const session = await openSession();
 *   return {
 *     rows: () => session.query(plan),
 *     close: (end) => closeSession(session, end),
 *   };
 * });
 * ```
 *
 * `close` runs once, when the reading has ended, also when `rows` throws, but not when opening failed. It gets how the reading ended, see {@link RowsEnd}. The caller gets the first error. When nothing failed before, that is the error of `close`.
 *
 * These mistakes are type errors, because each would lose something:
 *
 * - `close` is missing. The session would never be closed. Write `close: undefined` when there is nothing to close.
 * - `async () => runtime.query(plan)`. A promise that gives a result awaits it, so all rows would be read first. Leave out `async`.
 * - `async () => load()`, a promise of an array. TypeScript can't tell it from the line above. Use the second form.
 * - `rows: session.query(plan)`. If it throws, there is no `close` yet. Pass a function.
 * - `rows: await session.query(plan)` with a `close`. If the query fails, nobody gets the `close`. Pass a function.
 * - A generator function. Rows that have to be made one by one are the special case: {@link AsyncIterableResult.fromGenerator}.
 *
 * A fourth form is for a layer that may refuse rows while they are read, for example because a transaction has closed. It returns `{ rows, assertCanRead }` directly, not from an `async` function. `assertCanRead` is called before `rows`, when a row arrives, and before a loop asks for the next one. It has to throw when nobody may read on. The reading then ends as when a loop stops there, and rejects with its error.
 *
 * A class that extends this one and has a generator calls `super(() => AsyncIterableResult.fromGenerator(generator))`.
 */
export class AsyncIterableResult<Row> implements AsyncIterable<Row>, PromiseLike<Row[]> {
  // Release 8.0 had these three names. A class that extends this one may have a member of any other name, which `private` would not keep apart at run time, and a Proxy around a result can't read a `#` field. So a new member here breaks somebody's class.
  private generator: RowsReader<Row> | undefined;
  private consumedBy: RowConsumer | undefined;
  private bufferedArrayPromise: Promise<Row[]> | undefined;

  static {
    takeOwnRows = (result, consumer) => {
      const rows = result.generator;
      if (result.consumedBy !== undefined) throw iteratorConsumedError(result.consumedBy);
      invariant(rows !== undefined, 'A result that was not read has its rows');
      result.consumedBy = consumer;
      // A caller may keep the result, which must not keep the call, its transaction or its handle in memory.
      result.generator = undefined;
      return rows;
    };
    resultOf = <Row>(rows: RowsReader<Row>) =>
      new AsyncIterableResult<Row>(
        blindCast<AsyncGenerator<Row, void, unknown>, 'the constructor also takes our own readers'>(
          rows,
        ),
      );
  }

  constructor(getRows: GetRows<Row>);
  /** @deprecated Use {@link AsyncIterableResult.fromGenerator}, or pass a function that gets the rows, so that `await` takes all of them in one call and not one by one. */
  constructor(generator: AsyncGenerator<Row, void, unknown>);
  constructor(source: GetRows<Row> | AsyncGenerator<Row, void, unknown> | RowsReader<Row>) {
    if (typeof source === 'function') this.generator = new FirstReadRows<Row>(source, readerOf);
    else this.generator = source instanceof RowsReader ? source : new IteratorRows(source);
  }

  /** A result whose rows are made one after the other, for a layer that has to wait for each row and wants to hand it over as soon as it is ready, for example after decrypting it. Everywhere else, pass a function that gets the rows to the constructor: `await` then takes all of them in one call. */
  static fromGenerator<Row>(
    generator: AsyncGenerator<Row, void, unknown>,
  ): AsyncIterableResult<Row> {
    return resultOf(new IteratorRows(generator));
  }

  /** A result whose first read rejects with `error`, for a member that must report a failure through its result instead of throwing at the call. */
  static rejected<Row>(error: unknown): AsyncIterableResult<Row> {
    return AsyncIterableResult.fromGenerator(failWith<Row>(error));
  }

  [Symbol.asyncIterator](): AsyncIterator<Row> {
    const rows = takeOwnRows(this, 'iterator');
    return rows instanceof IteratorRows ? rows.iterator : new CallerIterator(rows);
  }

  toArray(): Promise<Row[]> {
    if (this.bufferedArrayPromise !== undefined) return this.bufferedArrayPromise;
    if (this.consumedBy === 'iterator') {
      return Promise.reject(
        iteratorConsumedError(
          'iterator',
          'The iterator was already consumed by a for-await loop. Use toArray() or await the result before iterating.',
        ),
      );
    }
    if (this.consumedBy !== undefined) {
      return Promise.reject(iteratorConsumedError(this.consumedBy));
    }
    const rows = takeOwnRows(this, 'bufferedArray');
    this.bufferedArrayPromise =
      rows instanceof IteratorRows
        ? readByForAwait(
            blindCast<
              AsyncGenerator<Row, void, unknown>,
              'only a generator that somebody gave to this result is read by its iterator'
            >(rows.iterator),
          )
        : rows.readAll(sameRow);
    return this.bufferedArrayPromise;
  }

  async first(): Promise<Row | null> {
    const rows = await this.toArray();
    return rows[0] ?? null;
  }

  async firstOrThrow(): Promise<Row> {
    const row = await this.first();
    if (row === null)
      throw runtimeError(
        'RUNTIME.NO_ROWS',
        'Expected at least one row, but none were returned',
        {},
      );
    return row;
  }

  // biome-ignore lint/suspicious/noThenProperty: PromiseLike implementation is intentional for await support.
  then<TResult1 = Row[], TResult2 = never>(
    onfulfilled?: ((value: Row[]) => TResult1 | PromiseLike<TResult1>) | undefined | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | undefined | null,
  ): PromiseLike<TResult1 | TResult2> {
    return this.toArray().then(onfulfilled, onrejected);
  }
}

/**
 * A result with each row of `result` passed through `map`. It takes the rows, so `result` counts as read from now on. When `result` had already been read, reading the new one rejects with `RUNTIME.ITERATOR_CONSUMED`. A `map` that throws ends the reading at that row, as when a loop stops there.
 */
export function mapRows<Row, Out>(
  result: AsyncIterableResult<Row>,
  map: (row: Row) => Out,
): AsyncIterableResult<Out> {
  try {
    return resultOf(new MappedRows(takeRows(result), map));
  } catch (error) {
    return AsyncIterableResult.rejected(error);
  }
}
