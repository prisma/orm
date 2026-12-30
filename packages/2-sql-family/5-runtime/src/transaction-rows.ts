import {
  type AsyncIterableResult,
  mapRows,
  RowSource,
  rowsOnFirstRead,
} from '@internal/framework-components/runtime';
import { resultAfterTransactionClosedError } from '@internal/sql-relational-core/ast';
import { transactionClosedError } from './runtime-transaction';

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
export class TransactionRows<Row> implements RowSource<Row> {
  readonly #refuse: () => void;
  readonly #rows: AsyncIterableResult<Row>;
  #loop: AsyncGenerator<Row, void, unknown> | undefined;

  constructor(isClosed: () => boolean, open: () => AsyncIterableResult<Row>) {
    const refuse = () => {
      if (isClosed()) throw resultAfterTransactionClosedError();
    };
    this.#refuse = refuse;
    this.#rows = rowsOnFirstRead(() => {
      if (isClosed()) throw transactionClosedError();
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
    return this.#looped().next();
  }

  return(): Promise<IteratorResult<Row, void>> {
    return this.#looped().return();
  }

  throw(error: unknown): Promise<IteratorResult<Row, void>> {
    return this.#looped().throw(error);
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.return();
  }

  #looped(): AsyncGenerator<Row, void, unknown> {
    this.#loop ??= refusedBetweenRows(this.#rows, this.#refuse);
    return this.#loop;
  }
}
