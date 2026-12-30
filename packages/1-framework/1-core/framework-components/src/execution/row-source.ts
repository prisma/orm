import type { NextAction } from '@internal/utils/structured-error';
import { type RuntimeErrorEnvelope, runtimeError } from './runtime-error';

/** The key of the method that makes a generator a {@link RowSource}. */
export const RowSource: unique symbol = Symbol.for('@prisma/row-source');

/** Rows a caller either loops over or takes all at once. The first read decides which; the other is then refused. */
export interface RowSource<Row> extends AsyncGenerator<Row, void, unknown> {
  /** Reads every row and passes each through `map` before reading the next. When `map` throws, no further row is read, the source is closed as when a loop stops, and the promise rejects with the error of `map`, also when closing fails. */
  [RowSource]<Out>(map: (row: Row) => Out): Promise<Out[]>;
}

export type RowResult<Row> = IteratorResult<Row, void>;

export const noMoreRows = { done: true, value: undefined } as const;

/** Whether `row` is still a promise. It tests for `done`, because that is faster than a test for `then`, and this runs for each row in each layer. `done` has to be a boolean, because the promises of some libraries have a method `done`. An iterator that somebody wrote may leave out `done`. Its result then counts as a promise, which does no harm, because `await` gives the same object. */
export function isRowPromise<Row>(
  row: RowResult<Row> | Promise<RowResult<Row>>,
): row is Promise<RowResult<Row>> {
  return !('done' in row && typeof row.done === 'boolean');
}

/** The key of the method that returns the next row itself when it is already there, and a promise only when it isn't. */
export const nextSkippingQueue: unique symbol = Symbol('nextSkippingQueue');

/** A row source with two ways to read the next row. `next()` is for callers: it puts overlapping reads in a queue, and always returns a promise. `[nextSkippingQueue]()` is for another row source that reads this one. Such a reader asks for one row at a time, so the read skips the queue, and a row that is already there is returned without a promise. */
export interface QueueSkippableRowSource<Row> extends RowSource<Row> {
  [nextSkippingQueue](): RowResult<Row> | Promise<RowResult<Row>>;
}

function isQueueSkippableRowSource<Row>(
  rows: AsyncGenerator<Row, void, unknown>,
): rows is QueueSkippableRowSource<Row> {
  return nextSkippingQueue in rows;
}

/** Reads the next row of `rows`, past its queue if it has one. Call it only when nothing else reads `rows`, and not again before the last call has settled. */
export function readNextAsOnlyReader<Row>(
  rows: AsyncGenerator<Row, void, unknown>,
): RowResult<Row> | Promise<RowResult<Row>> {
  return isQueueSkippableRowSource(rows) ? rows[nextSkippingQueue]() : rows.next();
}

export function isRowSource<Row>(rows: AsyncGenerator<Row, void, unknown>): rows is RowSource<Row> {
  return RowSource in rows;
}

export function sameRow<Row>(row: Row): Row {
  return row;
}

const closeErrorHandler = Symbol.for('@prisma/close-error-handler');

type CloseErrorHandler = (closeError: unknown) => void;

interface RowFunction<Row, Out> {
  (row: Row): Out;
  [closeErrorHandler]?: CloseErrorHandler | undefined;
}

/**
 * Registers `handler` for `map`. It is called when `map` throws while a `[RowSource]` read runs and closing the rows then fails, too; `StatementRows` also calls it when reading a row failed and closing fails after that. The caller only gets the first error, so this is how a layer learns that its connection may be broken.
 *
 * The handler is kept on `map`, and is not a parameter of `[RowSource]`, because that interface is public. A `WeakMap` would keep the memory of each finished query for longer.
 */
export function setCloseErrorHandler<Row, Out>(
  map: RowFunction<Row, Out>,
  handler: CloseErrorHandler | undefined,
): void {
  map[closeErrorHandler] = handler;
}

/** The handler that is registered for `map`, to register it for a function that calls `map`. */
export function closeErrorHandlerOf<Row, Out>(
  map: RowFunction<Row, Out>,
): CloseErrorHandler | undefined {
  return map[closeErrorHandler];
}

/** Every `[RowSource]` of the framework has to call this when closing its rows fails after `map` threw. */
export function callCloseErrorHandler<Row, Out>(
  map: RowFunction<Row, Out>,
  closeError: unknown,
): void {
  map[closeErrorHandler]?.(closeError);
}

export async function readAll<Row, Out>(
  rows: AsyncGenerator<Row, void, unknown>,
  map: (row: Row) => Out,
): Promise<Out[]> {
  if (isRowSource(rows)) return rows[RowSource](map);
  const read: Out[] = [];
  for (let next = await rows.next(); next.done !== true; next = await rows.next()) {
    try {
      read.push(map(next.value));
    } catch (error) {
      try {
        await rows.return();
      } catch (closeError) {
        callCloseErrorHandler(map, closeError);
      }
      throw error;
    }
  }
  return read;
}

function consumedVia(reader: string): string {
  return `AsyncIterableResult iterator has already been consumed via ${reader}. Each AsyncIterableResult can only be iterated once.`;
}

const consumers = {
  bufferedArray: {
    message: consumedVia('toArray()/then()'),
    why: 'The rows of a result can be read only once, and toArray() or await has already read them.',
    suggestion:
      'If you need to iterate multiple times, store the results from toArray() in a variable and reuse that.',
  },
  iterator: {
    message: consumedVia('for-await loop'),
    why: 'The rows of a result can be read only once, and a loop has already started to read them.',
    suggestion:
      'If you need to iterate multiple times, use toArray() to collect all results first.',
  },
  mappedResult: {
    message: consumedVia('another result that was made from it'),
    why: 'The rows of a result can be read only once, and only another result, which was made from this one, can read them now.',
    suggestion: 'Read the result that was made from this one.',
  },
  otherResultOfStatementRows: {
    message:
      'This AsyncIterableResult cannot be read, because its rows come from a StatementRows that another AsyncIterableResult has already started to read.',
    why: 'The rows of a StatementRows can be read through only one result, because two would each get only some of the rows.',
    suggestion:
      'Make only one result from each StatementRows. To make a new result from one that you have, use mapRows(result, …).',
  },
} as const;

export type RowConsumer = keyof typeof consumers;

export function iteratorConsumedError(
  consumedBy: RowConsumer,
  suggestion: string = consumers[consumedBy].suggestion,
): RuntimeErrorEnvelope {
  const { message, why } = consumers[consumedBy];
  const nextActions: readonly NextAction[] = [{ kind: 'edit-file', label: suggestion }];
  return Object.assign(
    runtimeError('RUNTIME.ITERATOR_CONSUMED', message, { consumedBy, suggestion }),
    { why, nextActions },
  );
}

/** The iterator that a caller's loop gets. The caller can make a new result from it and still call `next()` on it, or make two, so that both read at the same time. It therefore hides `[RowSource]` and `[nextSkippingQueue]`: every reader has to use `next()`, and the queue keeps their reads in order. Otherwise rows could be lost. */
export class NextOnlyRows<Row> implements AsyncGenerator<Row, void, unknown> {
  readonly #rows: AsyncGenerator<Row, void, unknown>;

  constructor(rows: AsyncGenerator<Row, void, unknown>) {
    this.#rows = rows;
  }

  next(): Promise<RowResult<Row>> {
    return this.#rows.next();
  }

  return(): Promise<RowResult<Row>> {
    return this.#rows.return();
  }

  throw(error: unknown): Promise<RowResult<Row>> {
    return this.#rows.throw(error);
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.#rows.return();
  }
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
    if (!isRowPromise(result)) {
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
      if (isRowPromise(result)) {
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
export class MappedRows<In, Out> implements QueueSkippableRowSource<Out> {
  readonly #rows: AsyncGenerator<In, void, unknown>;
  readonly #map: (row: In) => Out;
  readonly #queue = new ReadQueue<Out>();
  #finished = false;

  constructor(rows: AsyncGenerator<In, void, unknown>, map: (row: In) => Out) {
    this.#rows = rows;
    this.#map = map;
  }

  [RowSource]<Mapped>(map: (row: Out) => Mapped): Promise<Mapped[]> {
    const first = this.#map;
    const both = (row: In) => map(first(row));
    setCloseErrorHandler(both, closeErrorHandlerOf(map));
    return readAll(this.#rows, both);
  }

  [nextSkippingQueue](): RowResult<Out> | Promise<RowResult<Out>> {
    if (this.#finished) return noMoreRows;
    const row = readNextAsOnlyReader(this.#rows);
    return isRowPromise(row) ? Promise.resolve(row).then(this.#mapped) : this.#mapped(row);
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

  readonly #read = (): RowResult<Out> | Promise<RowResult<Out>> => this[nextSkippingQueue]();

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
    } catch {}
    throw error;
  }
}
