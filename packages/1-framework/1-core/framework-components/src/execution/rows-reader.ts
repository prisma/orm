import type { NextAction } from '@internal/utils/structured-error';
import { type RuntimeErrorEnvelope, runtimeError } from './runtime-error';

export type RowResult<Row> = IteratorResult<Row, void>;

export const noMoreRows = { done: true, value: undefined } as const;

/** Whether `row` is still a promise. It tests for `done`, because that is faster than a test for `then`, and this runs for each row in each layer. `done` has to be a boolean, because the promises of some libraries have a method `done`. An iterator that somebody wrote may leave out `done`. Its result then counts as a promise, which does no harm, because `await` gives the same object. */
export function isRowPromise<Row>(
  row: RowResult<Row> | Promise<RowResult<Row>>,
): row is Promise<RowResult<Row>> {
  return !('done' in row && typeof row.done === 'boolean');
}

/** Gets the error when closing the rows fails after something else has failed. The caller only gets the first error, so this is how a layer learns that its connection may be broken. */
export type OnCloseError = (closeError: unknown) => void;

/** The rows of a result, for one reader. The reader waits for each answer before it asks for something else, and either takes every row at once or asks for one after the other. */
export abstract class RowsReader<Row> {
  /** The next row itself when it is already there, and a promise only when it isn't. */
  abstract next(): RowResult<Row> | Promise<RowResult<Row>>;
  /** Reads every row and passes each through `map` before reading the next. When `map` throws, no further row is read, the rows are closed as when a loop stops, and the promise rejects with the error of `map`, also when closing fails. */
  abstract readAll<Out>(map: (row: Row) => Out, onCloseError?: OnCloseError): Promise<Out[]>;
  /** Ends the reading, as when a loop stops. */
  abstract stop(): Promise<void>;
  /** Ends the reading because the caller threw `error` in. A generator that somebody wrote may catch it and give another row. */
  abstract throw(error: unknown): Promise<RowResult<Row>>;
}

export function sameRow<Row>(row: Row): Row {
  return row;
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
  anotherResult: {
    message: consumedVia('another result that was made from it'),
    why: 'The rows of a result can be read only once, and only another result, which was made from this one, can read them now.',
    suggestion: 'Read the result that was made from this one.',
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

/** The rows of anything that `for await` takes. It asks for the iterator on the first read. */
export async function* eachRowOf<Row>(
  rows: AsyncIterable<Row, void> | Iterable<Row, void>,
): AsyncGenerator<Row, void, unknown> {
  // Not `yield*`, which replaces an error that the caller throws in when the source has no `throw()`.
  for await (const row of rows) yield row;
}

/** The rows of an iterator that isn't ours, such as a generator that somebody wrote, or a result of another copy of this package. They are read one by one. As in `for await`, any truthy `done` ends them, so whatever reads a result of such an iterator tests `done` in the same way. */
export class IteratorRows<Row> extends RowsReader<Row> {
  readonly iterator: AsyncIterator<Row, void>;

  constructor(iterator: AsyncIterator<Row, void>) {
    super();
    this.iterator = iterator;
  }

  next(): Promise<RowResult<Row>> {
    return this.iterator.next();
  }

  async readAll<Out>(map: (row: Row) => Out, onCloseError?: OnCloseError): Promise<Out[]> {
    const read: Out[] = [];
    for (let next = await this.next(); !next.done; next = await this.next()) {
      try {
        read.push(map(next.value));
      } catch (error) {
        try {
          await this.stop();
        } catch (closeError) {
          onCloseError?.(closeError);
        }
        throw error;
      }
    }
    return read;
  }

  async stop(): Promise<void> {
    await this.iterator.return?.();
  }

  async throw(error: unknown): Promise<RowResult<Row>> {
    if (this.iterator.throw !== undefined) return this.iterator.throw(error);
    try {
      await this.stop();
    } catch {
      // The caller gets the first error.
    }
    throw error;
  }
}

/** The rows of a generator that somebody gave to a result. As in release 8.0, a loop gets the generator itself, and `await` reads it as `for await` does, through its `[Symbol.asyncIterator]`, which may have been replaced to hide or change values. */
export class GeneratorRows<Row> extends IteratorRows<Row> {
  readonly #generator: AsyncGenerator<Row, void, unknown>;

  constructor(generator: AsyncGenerator<Row, void, unknown>) {
    super(generator);
    this.#generator = generator;
  }

  override async readAll<Out>(map: (row: Row) => Out, onCloseError?: OnCloseError): Promise<Out[]> {
    // An iterator that somebody wrote may be without this method.
    const iterator = this.#generator[Symbol.asyncIterator]?.() ?? this.#generator;
    return new IteratorRows(iterator).readAll(map, onCloseError);
  }
}

/** Rows that are all there. `stop()` does nothing here, and `next()` would still give rows, so the code that uses this has to let go of it after stopping. */
export class ArrayRows<Row> extends RowsReader<Row> {
  readonly #rows: Iterator<Row, void>;

  constructor(rows: Iterable<Row, void>) {
    super();
    this.#rows = rows[Symbol.iterator]();
  }

  next(): RowResult<Row> {
    return this.#rows.next();
  }

  async readAll<Out>(map: (row: Row) => Out): Promise<Out[]> {
    const read: Out[] = [];
    for (let next = this.next(); !next.done; next = this.next()) {
      read.push(map(next.value));
    }
    return read;
  }

  async stop(): Promise<void> {}

  async throw(error: unknown): Promise<RowResult<Row>> {
    throw error;
  }
}

/** `rows`, each passed through `map`. When `map` throws, or the caller throws in, `rows` is closed as when a loop stops. */
export class MappedRows<In, Out> extends RowsReader<Out> {
  readonly #rows: RowsReader<In>;
  readonly #map: (row: In) => Out;
  #finished = false;

  constructor(rows: RowsReader<In>, map: (row: In) => Out) {
    super();
    this.#rows = rows;
    this.#map = map;
  }

  readAll<Mapped>(map: (row: Out) => Mapped, onCloseError?: OnCloseError): Promise<Mapped[]> {
    const first = this.#map;
    return this.#rows.readAll((row) => map(first(row)), onCloseError);
  }

  next(): RowResult<Out> | Promise<RowResult<Out>> {
    if (this.#finished) return noMoreRows;
    const row = this.#rows.next();
    return isRowPromise(row) ? Promise.resolve(row).then(this.#mapped) : this.#mapped(row);
  }

  stop(): Promise<void> {
    this.#finished = true;
    return this.#rows.stop();
  }

  throw(error: unknown): Promise<RowResult<Out>> {
    return this.#stopAndThrow(error);
  }

  readonly #mapped = (result: RowResult<In>): RowResult<Out> | Promise<RowResult<Out>> => {
    if (result.done) return result;
    try {
      return { done: false, value: this.#map(result.value) };
    } catch (error) {
      return this.#stopAndThrow(error);
    }
  };

  async #stopAndThrow(error: unknown): Promise<never> {
    try {
      await this.stop();
    } catch {
      // The caller gets the first error.
    }
    throw error;
  }
}

interface WaitingRead<Row> {
  readonly read: () => RowResult<Row> | Promise<RowResult<Row>>;
  readonly resolve: (result: RowResult<Row>) => void;
  readonly reject: (error: unknown) => void;
}

/** Runs one read at a time, in the order they were asked for, as an async generator does. */
class ReadQueue<Row> {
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
      this.#release();
      return Promise.reject(error);
    }
    if (!isRowPromise(result)) {
      this.#release();
      return Promise.resolve(result);
    }
    return Promise.resolve(result).then(this.#pass, this.#fail);
  }

  readonly #pass = (result: RowResult<Row>): RowResult<Row> => {
    this.#release();
    return result;
  };

  readonly #fail = (error: unknown): never => {
    this.#release();
    throw error;
  };

  // The next read starts in a microtask of its own, so that the finished one settles first.
  #release(): void {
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
            this.#release();
          },
          (error: unknown) => {
            reject(error);
            this.#release();
          },
        );
        return;
      }
      resolve(result);
    }
    this.#busy = false;
  };
}

/** The iterator that a caller's loop gets. The caller may ask for a row before the last one has come, or wrap this iterator in several results and read them side by side, so the queue keeps the reads in order. */
export class CallerIterator<Row> implements AsyncGenerator<Row, void, unknown> {
  readonly #rows: RowsReader<Row>;
  readonly #queue = new ReadQueue<Row>();

  constructor(rows: RowsReader<Row>) {
    this.#rows = rows;
  }

  next(): Promise<RowResult<Row>> {
    return this.#queue.run(this.#read);
  }

  return(): Promise<RowResult<Row>> {
    return this.#queue.run(async () => {
      await this.#rows.stop();
      return noMoreRows;
    });
  }

  throw(error: unknown): Promise<RowResult<Row>> {
    return this.#queue.run(() => this.#rows.throw(error));
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.return();
  }

  readonly #read = (): RowResult<Row> | Promise<RowResult<Row>> => this.#rows.next();
}
