import {
  type AsyncIterableResult,
  mapRows,
  RowSource,
} from '@internal/framework-components/runtime';
import { resultAfterTransactionClosedError } from '@internal/sql-relational-core/ast';
import { transactionClosedError } from './runtime-transaction';

const noMoreRows = { done: true, value: undefined } as const;

/** The rows of the result that `open` returns, which is called on the first read. When it throws, that read rejects. */
export class RowsOnFirstRead<Row> implements RowSource<Row> {
  readonly #open: () => AsyncIterableResult<Row>;
  readonly #loop: (rows: AsyncIterableResult<Row>) => AsyncIterator<Row, void, unknown>;
  #result: AsyncIterableResult<Row> | undefined;
  #rows: AsyncIterator<Row, void, unknown> | undefined;
  #finished = false;

  constructor(
    open: () => AsyncIterableResult<Row>,
    loop: (rows: AsyncIterableResult<Row>) => AsyncIterator<Row, void, unknown> = (rows) =>
      rows[Symbol.asyncIterator](),
  ) {
    this.#open = open;
    this.#loop = loop;
  }

  async [RowSource]<Out>(map: (row: Row) => Out): Promise<Out[]> {
    return mapRows(this.#opened(), map).toArray();
  }

  next(): Promise<IteratorResult<Row, void>> {
    if (this.#rows === undefined) {
      if (this.#finished) return Promise.resolve(noMoreRows);
      try {
        this.#rows = this.#loop(this.#opened());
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

/** Hands over the rows and calls `refuse` before it asks for another one, which ends them when it throws. */
async function* refusedBetweenRows<Row>(
  rows: AsyncIterableResult<Row>,
  refuse: () => void,
): AsyncGenerator<Row, void, unknown> {
  for await (const row of rows) {
    yield row;
    refuse();
  }
}

/** The rows of a statement sent in a transaction, refused once the transaction has closed: before the first read, when a row arrives, and before a loop reads on. */
export class TransactionRows<Row> extends RowsOnFirstRead<Row> {
  constructor(isClosed: () => boolean, open: () => AsyncIterableResult<Row>) {
    const refuse = () => {
      if (isClosed()) throw resultAfterTransactionClosedError();
    };
    super(
      () => {
        if (isClosed()) throw transactionClosedError();
        return mapRows(open(), (row) => {
          refuse();
          return row;
        });
      },
      (rows) => refusedBetweenRows(rows, refuse),
    );
  }
}
