import { blindCast } from '@internal/utils/casts';
import { isThenable } from '@internal/utils/promise';
import { noMoreRows, type RowResult } from './row-source';

/** The rows of a statement that was sent, one step at a time. A step that needs no waiting returns no promise. */
export interface StatementSteps<Row> {
  next(): IteratorResult<Row, void> | Promise<IteratorResult<Row, void>>;
  /** Ends the reading. Does nothing once the rows have ended or were closed. `thrown` holds the error when the caller threw one in; when closing fails too, it rejects with that error. */
  close(thrown?: { readonly error: unknown }): Promise<void>;
}

type Source<Raw> =
  | { readonly waits: true; readonly iterator: AsyncIterator<Raw> }
  | { readonly waits: false; readonly iterator: Iterator<Raw> };

function sourceOf<Raw>(rows: AsyncIterable<Raw> | Iterable<Raw>): Source<Raw> {
  return Symbol.asyncIterator in rows
    ? { waits: true, iterator: rows[Symbol.asyncIterator]() }
    : { waits: false, iterator: rows[Symbol.iterator]() };
}

/** The rows of an iterable, each passed through `read`. Like `for await`, it does not close a source that ended or failed by itself. */
export class SourceSteps<Raw, Row> implements StatementSteps<Row> {
  readonly #source: Source<Raw>;
  readonly #read: (raw: Raw) => Row | Promise<Row>;
  #open = true;
  #first: Promise<IteratorResult<Raw>> | undefined;

  constructor(rows: AsyncIterable<Raw> | Iterable<Raw>, read: (raw: Raw) => Row | Promise<Row>) {
    this.#source = sourceOf(rows);
    this.#read = read;
  }

  /** Asks for the first row now, not at the first `next()`. */
  start(): this {
    const { waits, iterator } = this.#source;
    if (!waits) return this;
    try {
      this.#first = Promise.resolve(iterator.next());
    } catch (error) {
      this.#first = Promise.reject(error);
    }
    this.#first.catch(() => undefined);
    return this;
  }

  next(): RowResult<Row> | Promise<RowResult<Row>> {
    const { waits, iterator } = this.#source;
    let result: IteratorResult<Raw>;
    try {
      if (waits) {
        const row = this.#first ?? Promise.resolve(iterator.next());
        this.#first = undefined;
        return row.then(this.#step, this.#sourceFailed);
      }
      result = iterator.next();
    } catch (error) {
      return this.#sourceFailed(error);
    }
    // As in `for await` over an iterable that is not asynchronous, a row may be a promise.
    if (result.done !== true && isThenable(result.value)) {
      return Promise.resolve(result.value).then(this.#row);
    }
    return this.#step(result);
  }

  async close(thrown?: { readonly error: unknown }): Promise<void> {
    if (!this.#open) return;
    this.#open = false;
    try {
      await this.#source.iterator.return?.();
    } catch (error) {
      throw thrown === undefined ? error : thrown.error;
    }
  }

  readonly #step = (result: IteratorResult<Raw>): RowResult<Row> | Promise<RowResult<Row>> => {
    if (result.done !== true) return this.#row(result.value);
    this.#open = false;
    return noMoreRows;
  };

  readonly #row = (raw: Raw): RowResult<Row> | Promise<RowResult<Row>> => {
    const row = this.#read(raw);
    return isThenable(row) ? Promise.resolve(row).then(rowResult) : rowResult(row);
  };

  readonly #sourceFailed = (error: unknown): never => {
    this.#open = false;
    throw error;
  };
}

function rowResult<Row>(value: Row): RowResult<Row> {
  return { done: false, value };
}

/** The rows of an array, each passed through `read`: what {@link SourceSteps} gives for it, without an iterator's result for each row. */
export class ArraySteps<Raw, Row> implements StatementSteps<Row> {
  readonly #rows: readonly Raw[];
  readonly #read: (raw: Raw) => Row | Promise<Row>;
  #next = 0;

  constructor(rows: readonly Raw[], read: (raw: Raw) => Row | Promise<Row>) {
    this.#rows = rows;
    this.#read = read;
  }

  next(): RowResult<Row> | Promise<RowResult<Row>> {
    const index = this.#next;
    if (index >= this.#rows.length) return noMoreRows;
    this.#next = index + 1;
    const raw = blindCast<Raw | PromiseLike<Raw>, 'the index is within the rows'>(
      this.#rows[index],
    );
    // As in `for await` over an iterable that is not asynchronous, a row may be a promise.
    if (isThenable(raw)) return Promise.resolve(raw).then(this.#row);
    return this.#row(raw);
  }

  async close(): Promise<void> {
    this.#next = this.#rows.length;
  }

  readonly #row = (raw: Raw): RowResult<Row> | Promise<RowResult<Row>> => {
    const row = this.#read(raw);
    return isThenable(row) ? Promise.resolve(row).then(rowResult) : rowResult(row);
  };
}

/** The rows a statement's body yields, which sees an error that the caller throws in. */
export class BodySteps<Row> implements StatementSteps<Row> {
  readonly #iterator: AsyncIterator<Row>;
  #open = true;

  constructor(rows: AsyncIterable<Row>) {
    this.#iterator = rows[Symbol.asyncIterator]();
  }

  async next(): Promise<RowResult<Row>> {
    let result: IteratorResult<Row>;
    try {
      result = await this.#iterator.next();
    } catch (error) {
      this.#open = false;
      throw error;
    }
    if (result.done !== true) return result;
    this.#open = false;
    return noMoreRows;
  }

  async close(thrown?: { readonly error: unknown }): Promise<void> {
    if (!this.#open) return;
    this.#open = false;
    if (thrown === undefined || this.#iterator.throw === undefined) {
      await this.#iterator.return?.();
      return;
    }
    let result: IteratorResult<Row>;
    try {
      result = await this.#iterator.throw(thrown.error);
    } catch (error) {
      if (error !== thrown.error) throw error;
      return;
    }
    if (result.done !== true) await this.#iterator.return?.();
  }
}
