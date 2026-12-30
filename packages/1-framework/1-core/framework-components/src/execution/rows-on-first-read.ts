import { blindCast } from '@internal/utils/casts';
import { AsyncIterableResult, takeRows } from './async-iterable-result';
import {
  type DirectRows,
  ignore,
  isWaiting,
  iteratorConsumedError,
  nextRow,
  nextRowOf,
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

/** The rows of an array, for a reader that lets go of them when it stops. */
class ArrayRows<Row> implements DirectRows<Row> {
  readonly #rows: Iterator<Row, void>;

  constructor(rows: readonly Row[]) {
    this.#rows = rows.values();
  }

  async [RowSource]<Out>(map: (row: Row) => Out): Promise<Out[]> {
    const read: Out[] = [];
    for (let next = this[nextRow](); next.done !== true; next = this[nextRow]()) {
      read.push(map(next.value));
    }
    return read;
  }

  [nextRow](): RowResult<Row> {
    return this.#rows.next();
  }

  async next(): Promise<RowResult<Row>> {
    return this[nextRow]();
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

/** The rows of the result that `open` returns, which is called on the first read. */
class OpenedRows<Row> implements DirectRows<Row> {
  #open: (() => Rows<Row>) | undefined;
  readonly #check: (() => void) | undefined;
  readonly #queue = new ReadQueue<Row>();
  #rows: AsyncGenerator<Row, void, unknown> | undefined;

  constructor(open: () => Rows<Row>, check: (() => void) | undefined) {
    this.#open = open;
    this.#check = check;
  }

  async [RowSource]<Out>(
    map: (row: Row) => Out,
    closingFailed?: (error: unknown) => void,
  ): Promise<Out[]> {
    if (this.#open === undefined) throw iteratorConsumedError('iterator');
    const rows = this.#opened(this.#open);
    const check = this.#check;
    if (check === undefined) return readAll(rows, map, closingFailed);
    return readAll(
      rows,
      (row) => {
        check();
        return map(row);
      },
      closingFailed,
    );
  }

  [nextRow](): RowResult<Row> | Promise<RowResult<Row>> {
    if (this.#open !== undefined) {
      this.#rows = this.#opened(this.#open);
    } else if (this.#rows === undefined) {
      return noMoreRows;
    } else if (this.#check !== undefined) {
      try {
        this.#check();
      } catch (error) {
        return this.#stopAfter(error);
      }
    }
    let row: RowResult<Row> | Promise<RowResult<Row>>;
    try {
      row = nextRowOf(this.#rows);
    } catch (error) {
      return this.#fail(error);
    }
    return isWaiting(row) ? Promise.resolve(row).then(this.#pass, this.#fail) : this.#pass(row);
  }

  next(): Promise<RowResult<Row>> {
    return this.#queue.run(this.#read);
  }

  return(): Promise<RowResult<Row>> {
    return this.#queue.run(async () => {
      await this.#finished()?.return();
      return noMoreRows;
    });
  }

  throw(error: unknown): Promise<RowResult<Row>> {
    return this.#queue.run(() => {
      this.#open = undefined;
      // A generator that somebody wrote may catch the error and go on, so its rows are kept until they end.
      return this.#rows?.throw(error).then(this.#pass, this.#fail) ?? Promise.reject(error);
    });
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.return();
  }

  readonly #read = (): RowResult<Row> | Promise<RowResult<Row>> => this[nextRow]();

  readonly #pass = (result: RowResult<Row>): RowResult<Row> | Promise<RowResult<Row>> => {
    if (result.done === true) {
      this.#rows = undefined;
      return result;
    }
    if (this.#check !== undefined) {
      try {
        this.#check();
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
      await this.#finished()?.return();
    } catch {
      // The caller gets the first error.
    }
    throw error;
  }

  // Opened once, so that no read can send the statement again.
  #opened(open: () => Rows<Row>): AsyncGenerator<Row, void, unknown> {
    this.#open = undefined;
    this.#check?.();
    return sourceOf(open());
  }

  #finished(): AsyncGenerator<Row, void, unknown> | undefined {
    const rows = this.#rows;
    this.#open = undefined;
    this.#rows = undefined;
    return rows;
  }
}

interface Held<Resource, Row> {
  readonly resource: Resource;
  rows: AsyncGenerator<Row, void, unknown> | undefined;
}

class HeldRows<Resource, Row> implements DirectRows<Row> {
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

  [nextRow](): RowResult<Row> | Promise<RowResult<Row>> {
    if (!this.#started) return this.#start();
    const rows = this.#held?.rows;
    return rows === undefined ? noMoreRows : this.#nextOf(rows);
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

  readonly #read = (): RowResult<Row> | Promise<RowResult<Row>> => this[nextRow]();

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

  #nextOf(rows: AsyncGenerator<Row, void, unknown>): RowResult<Row> | Promise<RowResult<Row>> {
    let row: RowResult<Row> | Promise<RowResult<Row>>;
    try {
      row = nextRowOf(rows);
    } catch (error) {
      return this.#endAfter(error);
    }
    return isWaiting(row) ? Promise.resolve(row).then(this.#pass, this.#fail) : this.#pass(row);
  }

  readonly #pass = (result: RowResult<Row>): RowResult<Row> | Promise<RowResult<Row>> =>
    result.done === true ? this.#end({ outcome: 'succeeded' }).then(() => noMoreRows) : result;

  readonly #fail = (error: unknown): Promise<never> => this.#endAfter(error);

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
 * `check` is called before `rows`, when a row arrives and before a loop asks for another one. When it throws, no further row is read: the reading ends as when a loop stops there, and rejects with its error.
 *
 * With `holding`, that read first waits for `open`, and `rows` gets what it resolved to. `rows` stays a function of its own because a promise can't hold a result: it would read the rows of it. When `open` rejects, so does the read, and `close` is not called.
 *
 * Otherwise `close` is called once, when the reading has ended, and gets how: `succeeded` after the last row, `stopped` when the caller stopped or a function that maps this result afterwards threw, and `failed` with the error when anything else failed, also closing the rows after such a function threw, or the caller threw one in. The caller gets the first error; when there is none, what `close` rejects with.
 */
export function rowsOnFirstRead<Row>(
  rows: () => AsyncIterableResult<Row> | readonly Row[],
  options?: { check(): void },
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
  options?: Holding<Held> | { check(): void },
): AsyncIterableResult<Row> {
  if (options !== undefined && 'open' in options) {
    return new AsyncIterableResult(new HeldRows(rows, options));
  }
  return new AsyncIterableResult(
    new OpenedRows(
      blindCast<() => Rows<Row>, 'without open, rows takes nothing'>(rows),
      options === undefined ? undefined : () => options.check(),
    ),
  );
}
