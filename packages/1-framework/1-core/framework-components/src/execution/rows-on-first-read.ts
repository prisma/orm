import { blindCast } from '@internal/utils/casts';
import type { NonExhaustive } from '@internal/utils/types';
import { AsyncIterableResult, takeRows } from './async-iterable-result';
import {
  callCloseErrorHandler,
  closeErrorHandlerOf,
  isRowPromise,
  iteratorConsumedError,
  nextSkippingQueue,
  noMoreRows,
  type QueueSkippableRowSource,
  ReadQueue,
  type RowResult,
  RowSource,
  readAll,
  readNextAsOnlyReader,
  setCloseErrorHandler,
} from './row-source';

type ResultOrArray<Row> = AsyncIterableResult<Row> | readonly Row[];

/** How the reading ended. `stopped`: a loop stopped early, or a function passed to `mapRows` threw. `failed`: anything else went wrong, and `error` is the first such error. When closing the rows fails after a stop, the outcome is `failed` with the error of closing. */
type RowsEnd = NonExhaustive<
  | { readonly outcome: 'succeeded' | 'stopped' }
  | { readonly outcome: 'failed'; readonly error: unknown },
  'outcome'
>;

interface ResourceLifecycle<Resource> {
  open(): Promise<Resource>;
  close?(resource: Resource, end: RowsEnd): Promise<void>;
}

function isArray<Row>(rows: ResultOrArray<Row>): rows is readonly Row[] {
  return Array.isArray(rows);
}

function takeGenerator<Row>(rows: ResultOrArray<Row>): AsyncGenerator<Row, void, unknown> {
  return isArray(rows) ? new ArrayRows(rows) : takeRows(rows);
}

/** The rows of an array. `return()` doesn't end these rows, so the reader has to drop them. */
class ArrayRows<Row> implements QueueSkippableRowSource<Row> {
  readonly #rows: Iterator<Row, void>;

  constructor(rows: readonly Row[]) {
    this.#rows = rows.values();
  }

  async [RowSource]<Out>(map: (row: Row) => Out): Promise<Out[]> {
    const read: Out[] = [];
    for (
      let next = this[nextSkippingQueue]();
      next.done !== true;
      next = this[nextSkippingQueue]()
    ) {
      read.push(map(next.value));
    }
    return read;
  }

  [nextSkippingQueue](): RowResult<Row> {
    return this.#rows.next();
  }

  async next(): Promise<RowResult<Row>> {
    return this[nextSkippingQueue]();
  }

  async return(): Promise<RowResult<Row>> {
    return noMoreRows;
  }

  async throw(error: unknown): Promise<RowResult<Row>> {
    throw error;
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  async [Symbol.asyncDispose](): Promise<void> {}
}

class LazyRows<Row> implements QueueSkippableRowSource<Row> {
  #getRows: (() => ResultOrArray<Row>) | undefined;
  readonly #assertCanRead: (() => void) | undefined;
  readonly #queue = new ReadQueue<Row>();
  #rows: AsyncGenerator<Row, void, unknown> | undefined;

  constructor(getRows: () => ResultOrArray<Row>, assertCanRead: (() => void) | undefined) {
    this.#getRows = getRows;
    this.#assertCanRead = assertCanRead;
  }

  async [RowSource]<Out>(map: (row: Row) => Out): Promise<Out[]> {
    const rows = this.#takeRows();
    const assertCanRead = this.#assertCanRead;
    if (assertCanRead === undefined) return readAll(rows, map);
    const checkedMap = (row: Row): Out => {
      assertCanRead();
      return map(row);
    };
    setCloseErrorHandler(checkedMap, closeErrorHandlerOf(map));
    return readAll(rows, checkedMap);
  }

  [nextSkippingQueue](): RowResult<Row> | Promise<RowResult<Row>> {
    if (this.#getRows !== undefined) {
      this.#rows = this.#takeRows();
    } else if (this.#rows === undefined) {
      return noMoreRows;
    } else if (this.#assertCanRead !== undefined) {
      try {
        this.#assertCanRead();
      } catch (error) {
        return this.#stopAfter(error);
      }
    }
    let row: RowResult<Row> | Promise<RowResult<Row>>;
    try {
      row = readNextAsOnlyReader(this.#rows);
    } catch (error) {
      return this.#fail(error);
    }
    return isRowPromise(row)
      ? Promise.resolve(row).then(this.#checkOrFinish, this.#fail)
      : this.#checkOrFinish(row);
  }

  next(): Promise<RowResult<Row>> {
    return this.#queue.run(this.#read);
  }

  return(): Promise<RowResult<Row>> {
    return this.#queue.run(async () => {
      await this.#detachRows()?.return();
      return noMoreRows;
    });
  }

  throw(error: unknown): Promise<RowResult<Row>> {
    return this.#queue.run(() => {
      this.#getRows = undefined;
      // A generator that somebody wrote may catch the error and go on, so its rows are kept until they end.
      return (
        this.#rows?.throw(error).then(this.#checkOrFinish, this.#fail) ?? Promise.reject(error)
      );
    });
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.return();
  }

  readonly #read = (): RowResult<Row> | Promise<RowResult<Row>> => this[nextSkippingQueue]();

  // Checks again, because reading may have become forbidden while the row was on its way.
  readonly #checkOrFinish = (result: RowResult<Row>): RowResult<Row> | Promise<RowResult<Row>> => {
    if (result.done === true) {
      this.#rows = undefined;
      return result;
    }
    if (this.#assertCanRead !== undefined) {
      try {
        this.#assertCanRead();
      } catch (error) {
        return this.#stopAfter(error);
      }
    }
    return result;
  };

  readonly #fail = (error: unknown): never => {
    this.#rows = undefined;
    throw error;
  };

  /** Ends the rows as when a loop stops, and rejects with `error`, also when ending them fails. */
  async #stopAfter(error: unknown): Promise<never> {
    try {
      await this.#detachRows()?.return();
    } catch {}
    throw error;
  }

  // Cleared before the call, so that `getRows` runs only once, even when it throws. A second call could send the query twice.
  #takeRows(): AsyncGenerator<Row, void, unknown> {
    const getRows = this.#getRows;
    if (getRows === undefined) throw iteratorConsumedError('iterator');
    this.#getRows = undefined;
    this.#assertCanRead?.();
    return takeGenerator(getRows());
  }

  #detachRows(): AsyncGenerator<Row, void, unknown> | undefined {
    const rows = this.#rows;
    this.#getRows = undefined;
    this.#rows = undefined;
    return rows;
  }
}

interface OpenedResource<Resource, Row> {
  readonly resource: Resource;
  rows: AsyncGenerator<Row, void, unknown> | undefined;
}

/** Rows that need something open while they are read, such as a connection. */
class RowsWithResource<Resource, Row> implements QueueSkippableRowSource<Row> {
  readonly #getRows: (resource: Resource) => ResultOrArray<Row>;
  readonly #lifecycle: ResourceLifecycle<Resource>;
  readonly #queue = new ReadQueue<Row>();
  /** Until the first read, or until the caller stops before it. */
  #canOpen = true;
  #openedResource: OpenedResource<Resource, Row> | undefined;

  constructor(
    getRows: (resource: Resource) => ResultOrArray<Row>,
    lifecycle: ResourceLifecycle<Resource>,
  ) {
    this.#getRows = getRows;
    this.#lifecycle = lifecycle;
  }

  async [RowSource]<Out>(map: (row: Row) => Out): Promise<Out[]> {
    if (!this.#canOpen) throw iteratorConsumedError('iterator');
    this.#canOpen = false;
    this.#queue.hold();
    let mapFailed = false;
    let closeFailure: { readonly error: unknown } | undefined;
    const watchedMap = (row: Row): Out => {
      try {
        return map(row);
      } catch (error) {
        mapFailed = true;
        throw error;
      }
    };
    const reportCloseError = (closeError: unknown) => callCloseErrorHandler(map, closeError);
    setCloseErrorHandler(watchedMap, (closeError) => {
      closeFailure = { error: closeError };
      reportCloseError(closeError);
    });
    try {
      const resource = await this.#lifecycle.open();
      this.#openedResource = { resource, rows: undefined };
      let read: Out[];
      try {
        read = await readAll(takeGenerator(this.#getRows(resource)), watchedMap);
      } catch (error) {
        if (!mapFailed) return await this.#endAndThrow(error);
        if (closeFailure !== undefined) {
          return await this.#endAndThrow(error, { outcome: 'failed', ...closeFailure });
        }
        return await this.#endAndThrow(error, { outcome: 'stopped' }, reportCloseError);
      }
      await this.#end({ outcome: 'succeeded' });
      return read;
    } finally {
      this.#queue.release();
    }
  }

  [nextSkippingQueue](): RowResult<Row> | Promise<RowResult<Row>> {
    if (this.#canOpen) return this.#openAndReadFirst();
    const rows = this.#openedResource?.rows;
    return rows === undefined ? noMoreRows : this.#nextOf(rows);
  }

  next(): Promise<RowResult<Row>> {
    return this.#queue.run(this.#read);
  }

  return(): Promise<RowResult<Row>> {
    return this.#queue.run(async () => {
      this.#canOpen = false;
      try {
        await this.#openedResource?.rows?.return();
      } catch (error) {
        return this.#endAndThrow(error);
      }
      await this.#end({ outcome: 'stopped' });
      return noMoreRows;
    });
  }

  throw(error: unknown): Promise<RowResult<Row>> {
    return this.#queue.run(async () => {
      this.#canOpen = false;
      const rows = this.#openedResource?.rows;
      try {
        const thrown = await rows?.throw(error);
        // A generator that somebody wrote may catch the error and go on.
        if (thrown?.done === false) await rows?.return();
      } catch {
        // The caller gets the first error.
      }
      return this.#endAndThrow(error);
    });
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.return();
  }

  readonly #read = (): RowResult<Row> | Promise<RowResult<Row>> => this[nextSkippingQueue]();

  async #openAndReadFirst(): Promise<RowResult<Row>> {
    this.#canOpen = false;
    const resource = await this.#lifecycle.open();
    const opened: OpenedResource<Resource, Row> = { resource, rows: undefined };
    this.#openedResource = opened;
    try {
      opened.rows = takeGenerator(this.#getRows(resource));
    } catch (error) {
      return this.#endAndThrow(error);
    }
    return this.#nextOf(opened.rows);
  }

  #nextOf(rows: AsyncGenerator<Row, void, unknown>): RowResult<Row> | Promise<RowResult<Row>> {
    let row: RowResult<Row> | Promise<RowResult<Row>>;
    try {
      row = readNextAsOnlyReader(rows);
    } catch (error) {
      return this.#endAndThrow(error);
    }
    return isRowPromise(row)
      ? Promise.resolve(row).then(this.#endIfDone, this.#fail)
      : this.#endIfDone(row);
  }

  readonly #endIfDone = (result: RowResult<Row>): RowResult<Row> | Promise<RowResult<Row>> =>
    result.done === true ? this.#end({ outcome: 'succeeded' }).then(() => noMoreRows) : result;

  readonly #fail = (error: unknown): Promise<never> => this.#endAndThrow(error);

  async #endAndThrow(
    error: unknown,
    end: RowsEnd = { outcome: 'failed', error },
    onEndError?: (endError: unknown) => void,
  ): Promise<never> {
    await this.#end(end).catch((endError: unknown) => onEndError?.(endError));
    throw error;
  }

  async #end(end: RowsEnd): Promise<void> {
    const opened = this.#openedResource;
    this.#openedResource = undefined;
    if (opened !== undefined) await this.#lifecycle.close?.(opened.resource, end);
  }
}

/**
 * A result that gets its rows when it is first read. `getRows` is called then, once. If the caller stops before the first read, it is never called. When it throws, that read rejects. `await` reads all rows in one call, and not one by one.
 *
 * `assertCanRead` is called before `getRows`, when a row arrives, and before a loop asks for the next one. It has to throw when nobody may read on; what it returns is ignored. The reading then ends as when a loop stops there, and rejects with its error.
 *
 * With `lifecycle`, the first read waits for `open`, and `getRows` gets what `open` resolved to. Make the result inside `getRows`, and not in `open`: `open` returns a promise, and a promise that resolves to an `AsyncIterableResult` awaits it, which reads all its rows. When `open` rejects, so does the read, and `close` is not called. Leave out `close` when there is nothing to close.
 *
 * `close` is called once, when the reading has ended:
 * - `succeeded`: after the last row.
 * - `stopped`: the caller stopped, or a function that the caller passed to `mapRows` threw.
 * - `failed`: anything else failed, also closing the rows after such a stop, or the caller called `throw()`. ADR 366 names one rare exception, for awaited rows of a `RowSource` outside the framework: `stopped`, although closing them failed.
 *
 * A later release may add an outcome. After one that it doesn't know, `close` has to do the same as after a failure, for example destroy a connection and not give it back.
 *
 * The caller gets the first error. When nothing failed before, that is the error of `close`.
 */
export function rowsOnFirstRead<Row>(
  getRows: () => AsyncIterableResult<Row> | readonly Row[],
  options?: { assertCanRead(): void },
): AsyncIterableResult<Row>;
export function rowsOnFirstRead<Row, Resource>(
  getRows: (resource: Resource) => AsyncIterableResult<Row> | readonly Row[],
  lifecycle: {
    open(): Promise<Resource>;
    close?(
      resource: Resource,
      end: NonExhaustive<
        | { readonly outcome: 'succeeded' | 'stopped' }
        | { readonly outcome: 'failed'; readonly error: unknown },
        'outcome'
      >,
    ): Promise<void>;
  },
): AsyncIterableResult<Row>;
export function rowsOnFirstRead<Row, Resource>(
  getRows: (resource: Resource) => ResultOrArray<Row>,
  options?: ResourceLifecycle<Resource> | { assertCanRead(): void },
): AsyncIterableResult<Row> {
  if (options !== undefined && 'open' in options) {
    return new AsyncIterableResult(new RowsWithResource(getRows, options));
  }
  return new AsyncIterableResult(
    new LazyRows(
      blindCast<() => ResultOrArray<Row>, 'without open, getRows takes nothing'>(getRows),
      options === undefined ? undefined : () => options.assertCanRead(),
    ),
  );
}
