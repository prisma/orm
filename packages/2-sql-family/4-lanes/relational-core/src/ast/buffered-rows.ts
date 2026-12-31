import { blindCast } from '@internal/utils/casts';
import type { SqlQueryResult } from './driver-types';

const noMoreRows = { done: true, value: undefined } as const;

/** The record that has the values of a row under the names of its columns. When a name repeats, its last value counts. */
export function recordOf(
  columns: readonly string[],
  values: readonly unknown[],
): Record<string, unknown> {
  const record: Record<string, unknown> = {};
  columns.forEach((column, index) => {
    const value = values[index];
    // Assigning it would set the prototype of the record, and the column would be missing.
    if (column === '__proto__') {
      Object.defineProperty(record, column, {
        value,
        configurable: true,
        enumerable: true,
        writable: true,
      });
    } else record[column] = value;
  });
  return record;
}

/** Takes the function that fetches the rows out of a `BufferedRows` that nobody has begun to read, so that the statement can't be sent twice. Returns `undefined` for other rows, and also when somebody replaced the iterator of the object: that iterator may change the rows, so they have to go through it. */
let takeFetchFunction: (
  rows: AsyncIterable<unknown>,
) => (() => Promise<SqlQueryResult>) | undefined;

/**
 * The rows of a statement whose whole result the driver fetches at once, on the first read. A driver returns them from `query()`:
 *
 * ```ts
 * query<Row>(request: SqlExecuteRequest): BufferedRows<Row> {
 *   return new BufferedRows(async () => {
 *     const { fields, rows } = await client.query({ text: request.sql, values: request.params, rowMode: 'array' });
 *     return { columns: fields.map(({ name }) => name), rows };
 *   });
 * }
 * ```
 *
 * The function sends the statement. It runs at most once, synchronously when the rows are first read, and never when nobody reads them. Whoever loops over the rows gets a record for each. The SQL runtime takes the whole result instead, which costs less.
 *
 * The rows can be read once, like those of a generator: a second loop gets none. They have no `then()`: with one, an `async` function that returns them would read them all.
 */
export class BufferedRows<Row = Record<string, unknown>> implements AsyncIterable<Row> {
  static {
    const { [Symbol.asyncIterator]: ownIterator } = BufferedRows.prototype;
    takeFetchFunction = (rows) => {
      if (!(#fetchAll in rows) || rows.#iterator !== undefined) return undefined;
      return rows[Symbol.asyncIterator] === ownIterator ? rows.#takeFetchFunction() : undefined;
    };
  }

  #fetchAll: (() => Promise<SqlQueryResult>) | undefined;
  #iterator: AsyncGenerator<Row, void, unknown> | undefined;

  constructor(fetchAll: () => Promise<SqlQueryResult>) {
    this.#fetchAll = fetchAll;
  }

  [Symbol.asyncIterator](): AsyncGenerator<Row, void, unknown> {
    this.#iterator ??= this.#read();
    return this.#iterator;
  }

  async *#read(): AsyncGenerator<Row, void, unknown> {
    const fetchAll = this.#takeFetchFunction();
    if (fetchAll === undefined) return;
    const { columns, rows } = await fetchAll();
    for (const row of rows) {
      yield blindCast<Row, 'the caller types the rows of its statement'>(
        Array.isArray(row) ? recordOf(columns, row) : row,
      );
    }
  }

  #takeFetchFunction(): (() => Promise<SqlQueryResult>) | undefined {
    const fetchAll = this.#fetchAll;
    // The function holds the statement and its parameters, which would stay in memory as long as somebody keeps this object.
    this.#fetchAll = undefined;
    return fetchAll;
  }
}

/** Sends the statement of a `BufferedRows` that nobody has begun to read, and returns the whole result. For any other rows it sends nothing and returns `undefined`: they have to be read one by one. */
export function fetchWholeResult(
  rows: AsyncIterable<unknown>,
): Promise<SqlQueryResult> | undefined {
  return takeFetchFunction(rows)?.();
}

/** Calls `begin`, then `read`. When the promise of `read` settles, it calls the function that `begin` returned. It adds a single `then()`, because this runs for every query and each further promise costs time. */
function trackRead<T>(read: () => Promise<T>, begin: () => () => void): Promise<T> {
  const end = begin();
  let reading: Promise<T>;
  try {
    reading = Promise.resolve(read());
  } catch (error) {
    reading = Promise.reject(error);
  }
  return reading.then(
    (answer) => {
      end();
      return answer;
    },
    (error: unknown) => {
      end();
      throw error;
    },
  );
}

/** For a `BufferedRows` that nobody has begun to read, returns another one that calls `begin` right before it sends the statement, and the function that `begin` returned when the whole result is there, before the reader gets it. For any other rows it does nothing and returns `undefined`. */
export function trackWholeResult<Row>(
  rows: AsyncIterable<Row>,
  begin: () => () => void,
): BufferedRows<Row> | undefined {
  const fetchAll = takeFetchFunction(rows);
  return fetchAll && new BufferedRows<Row>(() => trackRead(fetchAll, begin));
}

/**
 * Returns the same rows, but calls `begin` right before the first read. `begin` returns a function, which is called when that read has settled, before the reader gets its result. The first read sends the statement and waits for its answer: every row when the driver has them all at once, and otherwise only the first one.
 *
 * For a `BufferedRows` it returns a `BufferedRows`, so that `fetchWholeResult` still works. Like `for await`, it doesn't close rows whose read failed: closing may wait for the statement, and the reader would get the error only then.
 */
export function trackFirstRead<Row>(
  rows: AsyncIterable<Row>,
  begin: () => () => void,
): AsyncIterable<Row> {
  const whole = trackWholeResult(rows, begin);
  if (whole !== undefined) return whole;
  return {
    [Symbol.asyncIterator]() {
      const iterator = rows[Symbol.asyncIterator]();
      let started = false;
      return {
        next: () => {
          if (started) return iterator.next();
          started = true;
          return trackRead(() => iterator.next(), begin);
        },
        return: async () => {
          await iterator.return?.();
          return noMoreRows;
        },
      };
    },
  };
}
