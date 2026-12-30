import { blindCast } from '@internal/utils/casts';
import { AsyncIterableResult, takeRows } from './async-iterable-result';
import {
  ignore,
  iteratorConsumedError,
  noMoreRows,
  ReadQueue,
  type RowResult,
  RowSource,
  readAll,
} from './row-source';

type Rows<Row> = AsyncIterableResult<Row> | readonly Row[];

/** How the reading ended. `failed` holds the first error, also one that the caller threw in. A function that maps the result afterwards and throws ends the reading as `stopped`, as in a loop, or as `failed` with the closing error when closing the rows fails then. */
type RowsEnd =
  | { readonly outcome: 'succeeded' | 'stopped' }
  | { readonly outcome: 'failed'; readonly error: unknown };

interface Holding<Held> {
  open(): Promise<Held>;
  close?(held: Held, end: RowsEnd): Promise<void>;
}

function isArray<Row>(rows: Rows<Row>): rows is readonly Row[] {
  return Array.isArray(rows);
}

function sourceOf<Row>(rows: Rows<Row>): AsyncGenerator<Row, void, unknown> {
  return isArray(rows) ? new ArrayRows(rows) : takeRows(rows);
}

class ArrayRows<Row> implements RowSource<Row> {
  #left: Iterator<Row> | undefined;

  constructor(rows: readonly Row[]) {
    this.#left = rows.values();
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
    this.#left = undefined;
    return noMoreRows;
  }

  async throw(error: unknown): Promise<RowResult<Row>> {
    this.#left = undefined;
    throw error;
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.return();
  }

  #next(): RowResult<Row> {
    const next = this.#left?.next();
    if (next !== undefined && next.done !== true) return next;
    this.#left = undefined;
    return noMoreRows;
  }
}

/** Adds nothing to a read but the first call of `open`: the rows queue overlapping reads and end by themselves. */
class OpenedRows<Row> implements RowSource<Row> {
  #open: (() => Rows<Row>) | undefined;
  #rows: AsyncGenerator<Row, void, unknown> | undefined;

  constructor(open: () => Rows<Row>) {
    this.#open = open;
  }

  async [RowSource]<Out>(
    map: (row: Row) => Out,
    closingFailed?: (error: unknown) => void,
  ): Promise<Out[]> {
    if (this.#open === undefined) throw iteratorConsumedError('iterator');
    return readAll(this.#opened(this.#open), map, closingFailed);
  }

  next(): Promise<RowResult<Row>> {
    if (this.#rows !== undefined) return this.#rows.next();
    if (this.#open === undefined) return Promise.resolve(noMoreRows);
    try {
      this.#rows = this.#opened(this.#open);
    } catch (error) {
      return Promise.reject(error);
    }
    return this.#rows.next();
  }

  async return(): Promise<RowResult<Row>> {
    this.#open = undefined;
    await this.#rows?.return();
    return noMoreRows;
  }

  throw(error: unknown): Promise<RowResult<Row>> {
    this.#open = undefined;
    return this.#rows?.throw(error) ?? Promise.reject(error);
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.return();
  }

  // Opened once, so that no read can send the statement again.
  #opened(open: () => Rows<Row>): AsyncGenerator<Row, void, unknown> {
    this.#open = undefined;
    return sourceOf(open());
  }
}

interface Held<Resource, Row> {
  readonly resource: Resource;
  rows: AsyncGenerator<Row, void, unknown> | undefined;
}

class HeldRows<Resource, Row> implements RowSource<Row> {
  readonly #rowsOf: (held: Resource) => Rows<Row>;
  readonly #holding: Holding<Resource>;
  readonly #queue = new ReadQueue<Row>();
  #started = false;
  #held: Held<Resource, Row> | undefined;

  constructor(rowsOf: (held: Resource) => Rows<Row>, holding: Holding<Resource>) {
    this.#rowsOf = rowsOf;
    this.#holding = holding;
  }

  async [RowSource]<Out>(
    map: (row: Row) => Out,
    closingFailed: (error: unknown) => void = ignore,
  ): Promise<Out[]> {
    if (this.#started) throw iteratorConsumedError('iterator');
    this.#started = true;
    this.#queue.hold();
    let mapping = false;
    let closingFailure: RowsEnd | undefined;
    try {
      const held = await this.#holding.open();
      this.#held = { resource: held, rows: undefined };
      let read: Out[];
      try {
        read = await readAll(
          sourceOf(this.#rowsOf(held)),
          (row) => {
            mapping = true;
            const mapped = map(row);
            mapping = false;
            return mapped;
          },
          (error) => {
            closingFailure = { outcome: 'failed', error };
            closingFailed(error);
          },
        );
      } catch (error) {
        if (!mapping) return await this.#endAfter(error);
        if (closingFailure !== undefined) return await this.#endAfter(error, closingFailure);
        return await this.#endAfter(error, { outcome: 'stopped' }, closingFailed);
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
        await this.#held?.rows?.return();
      } catch (error) {
        return this.#endAfter(error);
      }
      await this.#end({ outcome: 'stopped' });
      return noMoreRows;
    });
  }

  throw(error: unknown): Promise<RowResult<Row>> {
    return this.#queue.run(async () => {
      this.#started = true;
      const rows = this.#held?.rows;
      try {
        const thrown = await rows?.throw(error);
        // A generator that somebody wrote may catch the error and go on.
        if (thrown?.done === false) await rows?.return();
      } catch {
        // The caller gets the first error.
      }
      return this.#endAfter(error);
    });
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.return();
  }

  readonly #read = (): RowResult<Row> | Promise<RowResult<Row>> => {
    if (!this.#started) return this.#start();
    const rows = this.#held?.rows;
    return rows === undefined ? noMoreRows : this.#nextOf(rows);
  };

  async #start(): Promise<RowResult<Row>> {
    this.#started = true;
    const resource = await this.#holding.open();
    const held: Held<Resource, Row> = { resource, rows: undefined };
    this.#held = held;
    try {
      held.rows = sourceOf(this.#rowsOf(resource));
    } catch (error) {
      return this.#endAfter(error);
    }
    return this.#nextOf(held.rows);
  }

  // An iterator that somebody wrote may throw instead of returning a promise that rejects.
  async #nextOf(rows: AsyncGenerator<Row, void, unknown>): Promise<RowResult<Row>> {
    let row: RowResult<Row>;
    try {
      row = await rows.next();
    } catch (error) {
      return this.#endAfter(error);
    }
    return this.#pass(row);
  }

  readonly #pass = (result: RowResult<Row>): RowResult<Row> | Promise<RowResult<Row>> =>
    result.done === true ? this.#end({ outcome: 'succeeded' }).then(() => noMoreRows) : result;

  async #endAfter(
    error: unknown,
    end: RowsEnd = { outcome: 'failed', error },
    closingFailed: (error: unknown) => void = ignore,
  ): Promise<never> {
    await this.#end(end).catch(closingFailed);
    throw error;
  }

  async #end(end: RowsEnd): Promise<void> {
    const held = this.#held;
    this.#held = undefined;
    if (held !== undefined) await this.#holding.close?.(held.resource, end);
  }
}

/**
 * A result whose rows are opened on its first read: `rows` is called then, once, and never when the caller stops before. When it throws, that read rejects. An awaited result takes the rows of the one it opens in one call.
 *
 * With `holding`, that read first waits for `open`, and `rows` gets what it resolved to. `rows` stays a function of its own because a promise can't hold a result: it would read the rows of it. When `open` rejects, so does the read, and `close` is not called.
 *
 * Otherwise `close` is called once, when the reading has ended, and gets how: `succeeded` after the last row, `stopped` when the caller stopped or a function that maps this result afterwards threw, and `failed` with the error when anything else failed, also closing the rows after such a function threw, or the caller threw one in. The caller gets the first error; when there is none, what `close` rejects with.
 */
export function rowsOnFirstRead<Row>(
  rows: () => AsyncIterableResult<Row> | readonly Row[],
): AsyncIterableResult<Row>;
export function rowsOnFirstRead<Row, Held>(
  rows: (held: Held) => AsyncIterableResult<Row> | readonly Row[],
  holding: {
    open(): Promise<Held>;
    close?(
      held: Held,
      end:
        | { readonly outcome: 'succeeded' | 'stopped' }
        | { readonly outcome: 'failed'; readonly error: unknown },
    ): Promise<void>;
  },
): AsyncIterableResult<Row>;
export function rowsOnFirstRead<Row, Held>(
  rows: (held: Held) => Rows<Row>,
  holding?: Holding<Held>,
): AsyncIterableResult<Row> {
  return new AsyncIterableResult(
    holding === undefined
      ? new OpenedRows(blindCast<() => Rows<Row>, 'without holding, rows takes nothing'>(rows))
      : new HeldRows(rows, holding),
  );
}
