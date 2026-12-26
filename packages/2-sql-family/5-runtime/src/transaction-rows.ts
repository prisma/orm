import {
  type AsyncIterableResult,
  mapRows,
  RowSource,
  rowsOnFirstRead,
} from '@internal/framework-components/runtime';
import { transactionClosedError } from './runtime-transaction';

const noMoreRows = { done: true, value: undefined } as const;

/** The rows of a statement sent in a transaction, refused once the transaction has closed: before the first read, when a row arrives, and before a loop reads on. */
export class TransactionRows<Row> implements RowSource<Row> {
  readonly #isClosed: () => boolean;
  readonly #rows: AsyncIterableResult<Row>;
  #iterator: AsyncIterator<Row, void, unknown> | undefined;
  #reading = false;
  #stopped = false;

  constructor(isClosed: () => boolean, open: () => AsyncIterableResult<Row>) {
    this.#isClosed = isClosed;
    const refuse = () => {
      if (isClosed()) throw transactionClosedError();
    };
    this.#rows = rowsOnFirstRead(() => {
      refuse();
      return mapRows(open(), (row) => {
        refuse();
        return row;
      });
    });
  }

  async [RowSource]<Out>(map: (row: Row) => Out): Promise<Out[]> {
    return mapRows(this.#rows, map).toArray();
  }

  next(): Promise<IteratorResult<Row, void>> {
    if (this.#reading && !this.#stopped && this.#isClosed()) {
      return this.throw(transactionClosedError());
    }
    return this.#each().next().then(this.#read, this.#failed);
  }

  async return(): Promise<IteratorResult<Row, void>> {
    this.#stopped = true;
    await this.#each().return?.();
    return noMoreRows;
  }

  throw(error: unknown): Promise<IteratorResult<Row, void>> {
    this.#stopped = true;
    return this.#each().throw?.(error) ?? Promise.reject(error);
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.return();
  }

  #each(): AsyncIterator<Row, void, unknown> {
    this.#iterator ??= this.#rows[Symbol.asyncIterator]();
    return this.#iterator;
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
