import {
  type AsyncIterableResult,
  mapRows,
  RowSource,
} from '@internal/framework-components/runtime';
import { transactionClosedError } from './runtime-transaction';

const noMoreRows = { done: true, value: undefined } as const;

/** The rows of the result that `open` returns, which is called on the first read. When it throws, that read rejects. */
export class RowsOnFirstRead<Row> implements RowSource<Row> {
  readonly #open: () => AsyncIterableResult<Row>;
  #result: AsyncIterableResult<Row> | undefined;
  #rows: AsyncIterator<Row, void, unknown> | undefined;
  #finished = false;

  constructor(open: () => AsyncIterableResult<Row>) {
    this.#open = open;
  }

  async [RowSource]<Out>(map: (row: Row) => Out): Promise<Out[]> {
    return mapRows(this.#opened(), map).toArray();
  }

  next(): Promise<IteratorResult<Row, void>> {
    if (this.#rows === undefined) {
      if (this.#finished) return Promise.resolve(noMoreRows);
      try {
        this.#rows = this.#opened()[Symbol.asyncIterator]();
      } catch (error) {
        this.#finished = true;
        return Promise.reject(error);
      }
    }
    return this.#rows.next();
  }

  async return(): Promise<IteratorResult<Row, void>> {
    if (this.#rows === undefined) this.#finished = true;
    else await this.#rows.return?.();
    return noMoreRows;
  }

  throw(error: unknown): Promise<IteratorResult<Row, void>> {
    if (this.#rows?.throw !== undefined) return this.#rows.throw(error);
    this.#finished = true;
    return Promise.reject(error);
  }

  // Opened once, so that a second read is refused by the result and never sends the statement again.
  #opened(): AsyncIterableResult<Row> {
    this.#result ??= this.#open();
    return this.#result;
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.return();
  }
}

/** The rows of a statement sent in a transaction, refused once the transaction has closed: before the first read, when a row arrives, and before a loop reads on. */
export class TransactionRows<Row> extends RowsOnFirstRead<Row> {
  readonly #isClosed: () => boolean;
  #reading = false;
  #stopped = false;

  constructor(isClosed: () => boolean, open: () => AsyncIterableResult<Row>) {
    super(() => {
      if (isClosed()) throw transactionClosedError();
      return mapRows(open(), (row) => {
        if (isClosed()) throw transactionClosedError();
        return row;
      });
    });
    this.#isClosed = isClosed;
  }

  override next(): Promise<IteratorResult<Row, void>> {
    if (this.#reading && !this.#stopped && this.#isClosed()) {
      return this.throw(transactionClosedError());
    }
    return super.next().then(this.#read, this.#failed);
  }

  override return(): Promise<IteratorResult<Row, void>> {
    this.#stopped = true;
    return super.return();
  }

  override throw(error: unknown): Promise<IteratorResult<Row, void>> {
    this.#stopped = true;
    return super.throw(error);
  }

  readonly #read = (result: IteratorResult<Row, void>): IteratorResult<Row, void> => {
    this.#reading = result.done !== true;
    return result;
  };

  readonly #failed = (error: unknown): never => {
    this.#reading = false;
    throw error;
  };
}
