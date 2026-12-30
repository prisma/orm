import { blindCast } from '@internal/utils/casts';
import { AsyncIterableResult, takeRows } from './async-iterable-result';
import {
  handleCloseErrorAfter,
  iteratorConsumedError,
  noMoreRows,
  ReadQueue,
  type RowResult,
  RowSource,
  readAll,
  reportCloseErrorAfter,
} from './row-source';

type ResultOrArray<Row> = AsyncIterableResult<Row> | readonly Row[];

/** How the reading ended. When a function passed to `mapRows` throws, that counts as `stopped`, as when a loop stops early. `failed` has the first error that is not from such a function, which can be the error of closing the rows. */
type RowsEnd =
  | { readonly outcome: 'succeeded' | 'stopped' }
  | { readonly outcome: 'failed'; readonly error: unknown };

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

class ArrayRows<Row> implements RowSource<Row> {
  #remaining: Iterator<Row> | undefined;

  constructor(rows: readonly Row[]) {
    this.#remaining = rows.values();
  }

  async [RowSource]<Out>(map: (row: Row) => Out): Promise<Out[]> {
    const read: Out[] = [];
    for (let next = this.#next(); next.done !== true; next = this.#next()) {
      read.push(map(next.value));
    }
    return read;
  }

  async next(): Promise<RowResult<Row>> {
    return this.#next();
  }

  async return(): Promise<RowResult<Row>> {
    this.#remaining = undefined;
    return noMoreRows;
  }

  async throw(error: unknown): Promise<RowResult<Row>> {
    this.#remaining = undefined;
    throw error;
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.return();
  }

  #next(): RowResult<Row> {
    const next = this.#remaining?.next();
    if (next !== undefined && next.done !== true) return next;
    this.#remaining = undefined;
    return noMoreRows;
  }
}

/** The rows of the result that `getRows` returns. `getRows` is called on the first read. This class has no queue of its own, because that result already runs overlapping reads one after another. */
class LazyRows<Row> implements RowSource<Row> {
  #getRows: (() => ResultOrArray<Row>) | undefined;
  #rows: AsyncGenerator<Row, void, unknown> | undefined;

  constructor(getRows: () => ResultOrArray<Row>) {
    this.#getRows = getRows;
  }

  async [RowSource]<Out>(map: (row: Row) => Out): Promise<Out[]> {
    if (this.#getRows === undefined) throw iteratorConsumedError('iterator');
    return readAll(this.#takeRowsOnce(this.#getRows), map);
  }

  next(): Promise<RowResult<Row>> {
    if (this.#rows !== undefined) return this.#rows.next();
    if (this.#getRows === undefined) return Promise.resolve(noMoreRows);
    try {
      this.#rows = this.#takeRowsOnce(this.#getRows);
    } catch (error) {
      return Promise.reject(error);
    }
    return this.#rows.next();
  }

  async return(): Promise<RowResult<Row>> {
    this.#getRows = undefined;
    await this.#rows?.return();
    return noMoreRows;
  }

  throw(error: unknown): Promise<RowResult<Row>> {
    this.#getRows = undefined;
    return this.#rows?.throw(error) ?? Promise.reject(error);
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.return();
  }

  // Cleared before the call, so that `getRows` runs only once, even when it throws. A second call could send the query twice.
  #takeRowsOnce(getRows: () => ResultOrArray<Row>): AsyncGenerator<Row, void, unknown> {
    this.#getRows = undefined;
    return takeGenerator(getRows());
  }
}

interface OpenedResource<Resource, Row> {
  readonly resource: Resource;
  rows: AsyncGenerator<Row, void, unknown> | undefined;
}

/** Rows that need something open while they are read, such as a connection. */
class RowsWithResource<Resource, Row> implements RowSource<Row> {
  readonly #getRows: (resource: Resource) => ResultOrArray<Row>;
  readonly #lifecycle: ResourceLifecycle<Resource>;
  readonly #queue = new ReadQueue<Row>();
  /** Neither read nor stopped yet, so the first read may still open the resource. */
  #idle = true;
  #openedResource: OpenedResource<Resource, Row> | undefined;

  constructor(
    getRows: (resource: Resource) => ResultOrArray<Row>,
    lifecycle: ResourceLifecycle<Resource>,
  ) {
    this.#getRows = getRows;
    this.#lifecycle = lifecycle;
  }

  async [RowSource]<Out>(map: (row: Row) => Out): Promise<Out[]> {
    if (!this.#idle) throw iteratorConsumedError('iterator');
    this.#idle = false;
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
    const reportCloseError = (closeError: unknown) => reportCloseErrorAfter(map, closeError);
    handleCloseErrorAfter(watchedMap, (closeError) => {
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

  next(): Promise<RowResult<Row>> {
    return this.#queue.run(this.#read);
  }

  return(): Promise<RowResult<Row>> {
    return this.#queue.run(async () => {
      this.#idle = false;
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
      this.#idle = false;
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

  readonly #read = (): RowResult<Row> | Promise<RowResult<Row>> => {
    if (this.#idle) return this.#openAndReadFirst();
    const rows = this.#openedResource?.rows;
    return rows === undefined ? noMoreRows : this.#nextOf(rows);
  };

  async #openAndReadFirst(): Promise<RowResult<Row>> {
    this.#idle = false;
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

  // An iterator that somebody wrote may throw instead of returning a promise that rejects.
  async #nextOf(rows: AsyncGenerator<Row, void, unknown>): Promise<RowResult<Row>> {
    let row: RowResult<Row>;
    try {
      row = await rows.next();
    } catch (error) {
      return this.#endAndThrow(error);
    }
    return this.#endIfDone(row);
  }

  readonly #endIfDone = (result: RowResult<Row>): RowResult<Row> | Promise<RowResult<Row>> =>
    result.done === true ? this.#end({ outcome: 'succeeded' }).then(() => noMoreRows) : result;

  async #endAndThrow(
    error: unknown,
    end: RowsEnd = { outcome: 'failed', error },
    onCloseError?: (closeError: unknown) => void,
  ): Promise<never> {
    await this.#end(end).catch((closeError: unknown) => onCloseError?.(closeError));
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
 * With `lifecycle`, the first read waits for `open`, and `getRows` gets what `open` resolved to. Make the result that is read in `getRows`, and don't return it from `open`: an `AsyncIterableResult` can be awaited, so the promise would await it and read all its rows. When `open` rejects, so does the read, and `close` is not called. Leave out `close` when there is nothing to close.
 *
 * `close` is called once, when the reading has ended:
 * - `succeeded`: after the last row.
 * - `stopped`: the caller stopped, or a function that the caller passed to `mapRows` threw.
 * - `failed`: anything else failed, also closing the rows after such a stop, or the caller called `throw()`.
 *
 * The caller gets the first error. When nothing failed before, that is the error of `close`.
 */
export function rowsOnFirstRead<Row>(
  getRows: () => AsyncIterableResult<Row> | readonly Row[],
): AsyncIterableResult<Row>;
export function rowsOnFirstRead<Row, Resource>(
  getRows: (resource: Resource) => AsyncIterableResult<Row> | readonly Row[],
  lifecycle: {
    open(): Promise<Resource>;
    close?(
      resource: Resource,
      end:
        | { readonly outcome: 'succeeded' | 'stopped' }
        | { readonly outcome: 'failed'; readonly error: unknown },
    ): Promise<void>;
  },
): AsyncIterableResult<Row>;
export function rowsOnFirstRead<Row, Resource>(
  getRows: (resource: Resource) => ResultOrArray<Row>,
  lifecycle?: ResourceLifecycle<Resource>,
): AsyncIterableResult<Row> {
  return new AsyncIterableResult(
    lifecycle === undefined
      ? new LazyRows(
          blindCast<() => ResultOrArray<Row>, 'without a lifecycle, getRows takes nothing'>(
            getRows,
          ),
        )
      : new RowsWithResource(getRows, lifecycle),
  );
}
