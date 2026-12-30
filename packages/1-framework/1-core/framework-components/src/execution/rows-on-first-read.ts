import { blindCast } from '@internal/utils/casts';
import { AsyncIterableResult, takeRows } from './async-iterable-result';
import {
  iteratorConsumedError,
  noMoreRows,
  noop,
  ReadQueue,
  type RowResult,
  RowSource,
  readAll,
} from './row-source';

type Rows<Row> = AsyncIterableResult<Row> | readonly Row[];

/** How the reading ended. `failed` has the first error. When a function passed to `mapRows` throws, the outcome is `stopped`, as when a loop stops early. If closing the rows then fails, too, it is `failed` with that error. */
type RowsEnd =
  | { readonly outcome: 'succeeded' | 'stopped' }
  | { readonly outcome: 'failed'; readonly error: unknown };

interface ResourceLifecycle<Resource> {
  open(): Promise<Resource>;
  close?(resource: Resource, end: RowsEnd): Promise<void>;
}

function isArray<Row>(rows: Rows<Row>): rows is readonly Row[] {
  return Array.isArray(rows);
}

function sourceOf<Row>(rows: Rows<Row>): AsyncGenerator<Row, void, unknown> {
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
  #getRows: (() => Rows<Row>) | undefined;
  #rows: AsyncGenerator<Row, void, unknown> | undefined;

  constructor(getRows: () => Rows<Row>) {
    this.#getRows = getRows;
  }

  async [RowSource]<Out>(
    map: (row: Row) => Out,
    onCloseError?: (error: unknown) => void,
  ): Promise<Out[]> {
    if (this.#getRows === undefined) throw iteratorConsumedError('iterator');
    return readAll(this.#openRows(this.#getRows), map, onCloseError);
  }

  next(): Promise<RowResult<Row>> {
    if (this.#rows !== undefined) return this.#rows.next();
    if (this.#getRows === undefined) return Promise.resolve(noMoreRows);
    try {
      this.#rows = this.#openRows(this.#getRows);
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

  // Opened once, so that no read can send the statement again.
  #openRows(getRows: () => Rows<Row>): AsyncGenerator<Row, void, unknown> {
    this.#getRows = undefined;
    return sourceOf(getRows());
  }
}

/** The resource while it is open, and the rows that are read with it. */
interface OpenedResource<Resource, Row> {
  readonly resource: Resource;
  rows: AsyncGenerator<Row, void, unknown> | undefined;
}

/** Rows that need something open while they are read, such as a connection. */
class RowsWithResource<Resource, Row> implements RowSource<Row> {
  readonly #getRows: (resource: Resource) => Rows<Row>;
  readonly #lifecycle: ResourceLifecycle<Resource>;
  readonly #queue = new ReadQueue<Row>();
  #started = false;
  #openedResource: OpenedResource<Resource, Row> | undefined;

  constructor(getRows: (resource: Resource) => Rows<Row>, lifecycle: ResourceLifecycle<Resource>) {
    this.#getRows = getRows;
    this.#lifecycle = lifecycle;
  }

  async [RowSource]<Out>(
    map: (row: Row) => Out,
    onCloseError: (error: unknown) => void = noop,
  ): Promise<Out[]> {
    if (this.#started) throw iteratorConsumedError('iterator');
    this.#started = true;
    this.#queue.hold();
    let mapFailed = false;
    let closeError: { readonly error: unknown } | undefined;
    try {
      const resource = await this.#lifecycle.open();
      this.#openedResource = { resource, rows: undefined };
      let read: Out[];
      try {
        read = await readAll(
          sourceOf(this.#getRows(resource)),
          (row) => {
            try {
              return map(row);
            } catch (error) {
              mapFailed = true;
              throw error;
            }
          },
          (error) => {
            closeError = { error };
            onCloseError(error);
          },
        );
      } catch (error) {
        if (!mapFailed) return await this.#endAndThrow(error);
        if (closeError !== undefined) {
          return await this.#endAndThrow(error, { outcome: 'failed', error: closeError.error });
        }
        return await this.#endAndThrow(error, { outcome: 'stopped' }, onCloseError);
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
      this.#started = true;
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
      this.#started = true;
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
    if (!this.#started) return this.#openAndReadFirst();
    const rows = this.#openedResource?.rows;
    return rows === undefined ? noMoreRows : this.#nextOf(rows);
  };

  async #openAndReadFirst(): Promise<RowResult<Row>> {
    this.#started = true;
    const resource = await this.#lifecycle.open();
    const opened: OpenedResource<Resource, Row> = { resource, rows: undefined };
    this.#openedResource = opened;
    try {
      opened.rows = sourceOf(this.#getRows(resource));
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
    onCloseError: (error: unknown) => void = noop,
  ): Promise<never> {
    await this.#end(end).catch(onCloseError);
    throw error;
  }

  async #end(end: RowsEnd): Promise<void> {
    const opened = this.#openedResource;
    this.#openedResource = undefined;
    if (opened !== undefined) await this.#lifecycle.close?.(opened.resource, end);
  }
}

/**
 * A result that gets its rows when it is first read. `getRows` is called then, once. It is never called when the caller stops before. When it throws, that read rejects. `await` reads all rows in one call, and not one by one.
 *
 * With `lifecycle`, the first read waits for `open`, and `getRows` gets what `open` resolved to. `open` can't return the result itself, because a promise that resolves to a result would await it, and so read its rows. When `open` rejects, so does the read, and `close` is not called.
 *
 * `close` is called once, when the reading has ended:
 * - `succeeded`: after the last row.
 * - `stopped`: the caller stopped, or a function that the caller passed to `mapRows` threw.
 * - `failed`: anything else failed, or the caller threw an error in. Also when closing the rows failed after the caller stopped or such a function threw.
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
  getRows: (resource: Resource) => Rows<Row>,
  lifecycle?: ResourceLifecycle<Resource>,
): AsyncIterableResult<Row> {
  return new AsyncIterableResult(
    lifecycle === undefined
      ? new LazyRows(
          blindCast<() => Rows<Row>, 'without a lifecycle, getRows takes nothing'>(getRows),
        )
      : new RowsWithResource(getRows, lifecycle),
  );
}
