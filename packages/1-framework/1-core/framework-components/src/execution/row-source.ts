import type { NextAction } from '@internal/utils/structured-error';
import { type RuntimeErrorEnvelope, runtimeError } from './runtime-error';

/** The key of the method that makes a generator a {@link RowSource}. */
export const RowSource: unique symbol = Symbol.for('@prisma/row-source');

/** Rows a caller either loops over or takes all at once. The first read decides which; the other is then refused. */
export interface RowSource<Row> extends AsyncGenerator<Row, void, unknown> {
  /** Reads every row and passes each through `map` before reading the next. When `map` throws, no further row is read and the source is closed as when a loop stops. The caller gets the error of `map`. When closing fails then too, `closingFailed` gets that error, so that a layer that has to give something back, such as a connection, learns of it. */
  [RowSource]<Out>(
    map: (row: Row) => Out,
    closingFailed?: (error: unknown) => void,
  ): Promise<Out[]>;
}

export type RowResult<Row> = IteratorResult<Row, void>;

export const noMoreRows = { done: true, value: undefined } as const;

/** Whether a row source has to wait for the row. This runs for each row in each layer, and asking for `done` is cheaper than asking whether the row is a promise. Only a boolean counts, because promises of some libraries have a method `done`. A row whose `done` was left out is waited for, which does it no harm. */
export function isWaiting<Row>(
  row: RowResult<Row> | Promise<RowResult<Row>>,
): row is Promise<RowResult<Row>> {
  return !('done' in row && typeof row.done === 'boolean');
}

/** The key of the method that gives our own row sources' next row without a promise when nothing has to wait. */
export const nextRow: unique symbol = Symbol('nextRow');

/**
 * Rows that are read by one reader, which asks for a row only after it got the one before, as each of our row sources reads the one it is built on. So a row passes through all of them in one call, and only the outermost, which the caller holds, queues overlapping reads and makes a promise.
 */
export interface DirectRows<Row> extends RowSource<Row> {
  [nextRow](): RowResult<Row> | Promise<RowResult<Row>>;
}

function readsDirectly<Row>(rows: AsyncGenerator<Row, void, unknown>): rows is DirectRows<Row> {
  return nextRow in rows;
}

/** The next row of `rows`, for its only reader. */
export function nextRowOf<Row>(
  rows: AsyncGenerator<Row, void, unknown>,
): RowResult<Row> | Promise<RowResult<Row>> {
  return readsDirectly(rows) ? rows[nextRow]() : rows.next();
}

function isRowSource<Row>(rows: AsyncGenerator<Row, void, unknown>): rows is RowSource<Row> {
  return RowSource in rows;
}

export function sameRow<Row>(row: Row): Row {
  return row;
}

export function ignore(): void {}

/** See {@link RowSource}. Any other generator is read row by row. */
export async function readAll<Row, Out>(
  rows: AsyncGenerator<Row, void, unknown>,
  map: (row: Row) => Out,
  closingFailed: (error: unknown) => void = ignore,
): Promise<Out[]> {
  if (isRowSource(rows)) return rows[RowSource](map, closingFailed);
  const read: Out[] = [];
  for (let next = await rows.next(); next.done !== true; next = await rows.next()) {
    try {
      read.push(map(next.value));
    } catch (error) {
      try {
        await rows.return();
      } catch (closingError) {
        closingFailed(closingError);
      }
      throw error;
    }
  }
  return read;
}

const consumers = {
  bufferedArray: {
    by: 'toArray()/then()',
    suggestion:
      'If you need to iterate multiple times, store the results from toArray() in a variable and reuse that.',
  },
  iterator: {
    by: 'for-await loop',
    suggestion:
      'If you need to iterate multiple times, use toArray() to collect all results first.',
  },
  mappedResult: {
    by: 'another result that was made from it',
    suggestion: 'Read the result that was made from this one.',
  },
  otherResult: {
    by: 'another result made from the same rows',
    suggestion: 'Make only one result from each StatementRows.',
  },
} as const;

export type RowConsumer = keyof typeof consumers;

export function iteratorConsumedError(
  consumedBy: RowConsumer,
  suggestion: string = consumers[consumedBy].suggestion,
): RuntimeErrorEnvelope {
  const { by } = consumers[consumedBy];
  const nextActions: readonly NextAction[] = [{ kind: 'edit-file', label: suggestion }];
  return Object.assign(
    runtimeError(
      'RUNTIME.ITERATOR_CONSUMED',
      `AsyncIterableResult iterator has already been consumed via ${by}. Each AsyncIterableResult can only be iterated once.`,
      { consumedBy, suggestion },
    ),
    {
      why: `The rows of a statement are handed over once, and they were already read via ${by}.`,
      nextActions,
    },
  );
}

interface WaitingRead<Row> {
  readonly read: () => RowResult<Row> | Promise<RowResult<Row>>;
  readonly resolve: (result: RowResult<Row>) => void;
  readonly reject: (error: unknown) => void;
}

/** Runs one read at a time, in the order they were asked for, as an async generator does. */
export class ReadQueue<Row> {
  #busy = false;
  readonly #waiting: WaitingRead<Row>[] = [];

  run(read: () => RowResult<Row> | Promise<RowResult<Row>>): Promise<RowResult<Row>> {
    if (this.#busy) {
      return new Promise((resolve, reject) => this.#waiting.push({ read, resolve, reject }));
    }
    // Busy before it reads, because what it calls, such as a hook, may ask for the next row.
    this.#busy = true;
    let result: RowResult<Row> | Promise<RowResult<Row>>;
    try {
      result = read();
    } catch (error) {
      this.release();
      return Promise.reject(error);
    }
    if (!isWaiting(result)) {
      this.release();
      return Promise.resolve(result);
    }
    return Promise.resolve(result).then(this.#pass, this.#fail);
  }

  readonly #pass = (result: RowResult<Row>): RowResult<Row> => {
    this.release();
    return result;
  };

  readonly #fail = (error: unknown): never => {
    this.release();
    throw error;
  };

  /** Makes the reads that follow wait until `release`, for a reading that takes every row. */
  hold(): void {
    this.#busy = true;
  }

  // The next read starts in a microtask of its own, so that the finished one settles first.
  release(): void {
    if (this.#waiting.length === 0) this.#busy = false;
    else queueMicrotask(this.#runWaiting);
  }

  readonly #runWaiting = (): void => {
    for (let next = this.#waiting.shift(); next !== undefined; next = this.#waiting.shift()) {
      const { read, resolve, reject } = next;
      let result: RowResult<Row> | Promise<RowResult<Row>>;
      try {
        result = read();
      } catch (error) {
        reject(error);
        continue;
      }
      if (isWaiting(result)) {
        Promise.resolve(result).then(
          (row) => {
            resolve(row);
            this.release();
          },
          (error: unknown) => {
            reject(error);
            this.release();
          },
        );
        return;
      }
      resolve(result);
    }
    this.#busy = false;
  };
}

/** `rows`, each passed through `map`. When `map` throws, or the caller throws in, `rows` is closed as when a loop stops. */
export class MappedRows<In, Out> implements DirectRows<Out> {
  readonly #rows: AsyncGenerator<In, void, unknown>;
  readonly #map: (row: In) => Out;
  readonly #queue = new ReadQueue<Out>();
  #finished = false;

  constructor(rows: AsyncGenerator<In, void, unknown>, map: (row: In) => Out) {
    this.#rows = rows;
    this.#map = map;
  }

  [RowSource]<Mapped>(
    map: (row: Out) => Mapped,
    closingFailed?: (error: unknown) => void,
  ): Promise<Mapped[]> {
    const first = this.#map;
    return readAll(this.#rows, (row) => map(first(row)), closingFailed);
  }

  [nextRow](): RowResult<Out> | Promise<RowResult<Out>> {
    if (this.#finished) return noMoreRows;
    const row = nextRowOf(this.#rows);
    return isWaiting(row) ? Promise.resolve(row).then(this.#mapped) : this.#mapped(row);
  }

  next(): Promise<RowResult<Out>> {
    return this.#queue.run(this.#read);
  }

  return(): Promise<RowResult<Out>> {
    return this.#queue.run(async () => {
      this.#finished = true;
      await this.#rows.return();
      return noMoreRows;
    });
  }

  throw(error: unknown): Promise<RowResult<Out>> {
    return this.#queue.run(() => this.#stopAfter(error));
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.return();
  }

  readonly #read = (): RowResult<Out> | Promise<RowResult<Out>> => this[nextRow]();

  readonly #mapped = (result: RowResult<In>): RowResult<Out> | Promise<RowResult<Out>> => {
    if (result.done === true) return result;
    try {
      return { done: false, value: this.#map(result.value) };
    } catch (error) {
      return this.#stopAfter(error);
    }
  };

  /** Closes the rows and rejects with `error`, also when closing fails. */
  async #stopAfter(error: unknown): Promise<never> {
    this.#finished = true;
    try {
      await this.#rows.return();
    } catch {
      // The caller gets the first error.
    }
    throw error;
  }
}
