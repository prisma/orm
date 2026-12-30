import { isThenable } from '@internal/utils/promise';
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

function isRowSource<Row>(rows: AsyncGenerator<Row, void, unknown>): rows is RowSource<Row> {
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
function closeErrorHandlerOf<Row, Out>(map: RowFunction<Row, Out>): CloseErrorHandler | undefined {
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
} as const;

export type RowConsumer = keyof typeof consumers;

export function iteratorConsumedError(
  consumedBy: RowConsumer,
  suggestion: string = consumers[consumedBy].suggestion,
): RuntimeErrorEnvelope {
  return runtimeError(
    'RUNTIME.ITERATOR_CONSUMED',
    `AsyncIterableResult iterator has already been consumed via ${consumers[consumedBy].by}. Each AsyncIterableResult can only be iterated once.`,
    { consumedBy, suggestion },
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
    if (!isThenable(result)) {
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
      if (isThenable(result)) {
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
export class MappedRows<In, Out> implements RowSource<Out> {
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

  readonly #read = (): RowResult<Out> | Promise<RowResult<Out>> =>
    this.#finished ? noMoreRows : this.#rows.next().then(this.#mapped);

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
