import {
  type AsyncIterableResult,
  mapRows,
  RowSource,
  rowsOnFirstRead,
} from '@internal/framework-components/runtime';
import { resultAfterTransactionClosedError } from '@internal/sql-relational-core/ast';
import { transactionClosedError } from './runtime-transaction';

/** Hands over the rows, and calls `assertOpen` before it asks for the next one. When that throws, the rows end with its error. */
async function* rowsWhileOpen<Row>(
  rows: AsyncIterableResult<Row>,
  assertOpen: () => void,
): AsyncGenerator<Row, void, unknown> {
  for await (const row of rows) {
    yield row;
    assertOpen();
  }
}

/** The rows of a statement sent in a transaction, refused once the transaction has closed: before the first read, when a row arrives, and before a loop reads on. */
export class TransactionRows<Row> implements RowSource<Row> {
  readonly #assertOpen: () => void;
  readonly #rows: AsyncIterableResult<Row>;
  #iterator: AsyncGenerator<Row, void, unknown> | undefined;

  constructor(isClosed: () => boolean, getRows: () => AsyncIterableResult<Row>) {
    const assertOpen = () => {
      if (isClosed()) throw resultAfterTransactionClosedError();
    };
    this.#assertOpen = assertOpen;
    this.#rows = rowsOnFirstRead(() => {
      if (isClosed()) throw transactionClosedError();
      return mapRows(getRows(), (row) => {
        assertOpen();
        return row;
      });
    });
  }

  async [RowSource]<Out>(map: (row: Row) => Out): Promise<Out[]> {
    return mapRows(this.#rows, map).toArray();
  }

  next(): Promise<IteratorResult<Row, void>> {
    return this.#getIterator().next();
  }

  return(): Promise<IteratorResult<Row, void>> {
    return this.#getIterator().return();
  }

  throw(error: unknown): Promise<IteratorResult<Row, void>> {
    return this.#getIterator().throw(error);
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.return();
  }

  #getIterator(): AsyncGenerator<Row, void, unknown> {
    this.#iterator ??= rowsWhileOpen(this.#rows, this.#assertOpen);
    return this.#iterator;
  }
}
