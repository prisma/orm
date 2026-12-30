import { invariant } from '@internal/utils/assertions';
import {
  isRowSource,
  iteratorConsumedError,
  MappedRows,
  PlainRowGenerator,
  type RowConsumer,
  readAll,
  sameRow,
} from './row-source';
import { runtimeError } from './runtime-error';
import { claimIfStatementRows } from './statement-rows';

async function* failWith<Row>(error: unknown): AsyncGenerator<Row, void, unknown> {
  yield* await Promise.reject<readonly Row[]>(error);
}

/** Takes the rows out of `result` and marks it as read. Throws when it was read before. */
export let takeRows: <Row>(result: AsyncIterableResult<Row>) => AsyncGenerator<Row, void, unknown>;

export class AsyncIterableResult<Row> implements AsyncIterable<Row>, PromiseLike<Row[]> {
  private generator: AsyncGenerator<Row, void, unknown> | undefined;
  private consumedBy: RowConsumer | undefined;
  private bufferedArrayPromise: Promise<Row[]> | undefined;

  static {
    takeRows = (result) => result.take('mappedResult');
  }

  /** A `RowSource` is asked for all its rows at once when the result is awaited; any other generator is read row by row. */
  constructor(generator: AsyncGenerator<Row, void, unknown>) {
    this.generator = generator;
  }

  /** A result whose first read rejects with `error`, for a member that must report a failure through its result instead of throwing at the call. */
  static rejected<Row>(error: unknown): AsyncIterableResult<Row> {
    return new AsyncIterableResult(failWith<Row>(error));
  }

  private take(consumer: RowConsumer): AsyncGenerator<Row, void, unknown> {
    const { generator } = this;
    if (this.consumedBy !== undefined) throw iteratorConsumedError(this.consumedBy);
    invariant(generator !== undefined, 'A result that was not read has its rows');
    claimIfStatementRows(generator);
    this.consumedBy = consumer;
    // A caller may keep the result, which must not keep the call, its transaction or its handle in memory.
    this.generator = undefined;
    return generator;
  }

  [Symbol.asyncIterator](): AsyncIterator<Row> {
    const rows = this.take('iterator');
    return isRowSource(rows) ? new PlainRowGenerator(rows) : rows;
  }

  toArray(): Promise<Row[]> {
    if (this.bufferedArrayPromise !== undefined) return this.bufferedArrayPromise;
    if (this.consumedBy === 'iterator') {
      return Promise.reject(
        iteratorConsumedError(
          'iterator',
          'The iterator was already consumed by a for-await loop. Use toArray() or await the result before iterating.',
        ),
      );
    }
    if (this.consumedBy !== undefined) {
      return Promise.reject(iteratorConsumedError(this.consumedBy));
    }
    let rows: AsyncGenerator<Row, void, unknown>;
    try {
      rows = this.take('bufferedArray');
    } catch (error) {
      return Promise.reject(error);
    }
    this.bufferedArrayPromise = readAll(rows, sameRow);
    return this.bufferedArrayPromise;
  }

  async first(): Promise<Row | null> {
    const rows = await this.toArray();
    return rows[0] ?? null;
  }

  async firstOrThrow(): Promise<Row> {
    const row = await this.first();
    if (row === null)
      throw runtimeError(
        'RUNTIME.NO_ROWS',
        'Expected at least one row, but none were returned',
        {},
      );
    return row;
  }

  // biome-ignore lint/suspicious/noThenProperty: PromiseLike implementation is intentional for await support.
  then<TResult1 = Row[], TResult2 = never>(
    onfulfilled?: ((value: Row[]) => TResult1 | PromiseLike<TResult1>) | undefined | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | undefined | null,
  ): PromiseLike<TResult1 | TResult2> {
    return this.toArray().then(onfulfilled, onrejected);
  }
}

/**
 * A result with each row of `result` passed through `map`. It takes the rows, so `result` counts as read from now on. When `result` had already been read, reading the new one rejects with `RUNTIME.ITERATOR_CONSUMED`. A `map` that throws ends the reading at that row, as when a loop stops there.
 */
export function mapRows<Row, Out>(
  result: AsyncIterableResult<Row>,
  map: (row: Row) => Out,
): AsyncIterableResult<Out> {
  try {
    return new AsyncIterableResult(new MappedRows(takeRows(result), map));
  } catch (error) {
    return AsyncIterableResult.rejected(error);
  }
}
