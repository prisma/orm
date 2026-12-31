import type { NonExhaustive } from '@internal/utils/types';
import type { AsyncIterableResult } from './async-iterable-result';
import {
  isRowPromise,
  noMoreRows,
  type OnCloseError,
  type RowResult,
  RowsReader,
} from './rows-reader';
import { runtimeError } from './runtime-error';

/**
 * How the reading of a result ended. `stopped`: a loop stopped early, or a function passed to `mapRows` threw. `failed`: anything else went wrong, and `error` is the first such error. When closing the rows fails after a stop, the outcome is `failed` with the error of closing.
 *
 * A later release may add an outcome. After one that it doesn't know, a layer has to do the same as after a failure, for example destroy a connection and not give it back.
 */
export type RowsEnd = NonExhaustive<
  | { readonly outcome: 'succeeded' | 'stopped' }
  | { readonly outcome: 'failed'; readonly error: unknown },
  'outcome'
>;

/** The rows that a function hands to a new result: those of another result, or an array. */
export type Rows<Row> = AsyncIterableResult<Row> | readonly Row[];

/** Rows, and what has to be closed when they have been read. `close` has to be there, as `undefined` when there is nothing to close, so that a forgotten one is a type error. */
export type OpenedRows<Row> =
  | { readonly rows: readonly Row[]; readonly close: undefined }
  | {
      readonly rows: () => Rows<Row>;
      readonly close: ((end: RowsEnd) => Promise<void>) | undefined;
    };

/** Rows that a layer may refuse while they are read. */
export interface RefusableRows<Row> {
  readonly rows: () => Rows<Row>;
  readonly assertCanRead: () => void;
}

/** What `new AsyncIterableResult` takes. */
export type GetRows<Row> = () =>
  | Rows<Row>
  | OpenedRows<Row>
  | Promise<OpenedRows<Row>>
  | RefusableRows<Row>;

interface Opened {
  readonly rows: unknown;
  readonly close?: ((end: RowsEnd) => Promise<void>) | undefined;
  readonly assertCanRead?: (() => void) | undefined;
}

/** Gives a reader for a result, an array or anything else that can be looped over, and `undefined` for other values. */
export type ReaderOf = <Row>(rows: unknown) => RowsReader<Row> | undefined;

function invalidRowsError(problem: string, nextAction: string): Error {
  const error = runtimeError(
    'RUNTIME.ROWS_INVALID',
    `The function that was passed to new AsyncIterableResult() ${problem}. ${nextAction}`,
    {},
  );
  return Object.assign(error, {
    why: 'The function runs on the first read, and has to give the rows in one of the forms that the type of the constructor names.',
    nextActions: [{ kind: 'edit-file' as const, label: nextAction }],
  });
}

function isOpened(given: unknown): given is Opened {
  return typeof given === 'object' && given !== null && 'rows' in given;
}

/** A copy of `isThenable` on purpose. `isThenable` runs for each row, and V8 slows it down for all rows once it has seen more than four shapes of objects. Calling it here would add shapes. */
export function isPromise(given: unknown): given is PromiseLike<unknown> {
  return (
    typeof given === 'object' &&
    given !== null &&
    'then' in given &&
    typeof given.then === 'function'
  );
}

function kindOf(value: unknown): string {
  if (value === undefined || value === null) return String(value);
  if (isPromise(value)) return 'a promise';
  return typeof value === 'object' ? 'an object without rows' : `a ${typeof value}`;
}

function notRowsError(given: unknown, fromPromise: boolean): Error {
  if (!fromPromise) {
    return invalidRowsError(
      `returned ${kindOf(given)} instead of rows`,
      'Return an AsyncIterableResult or an array, or an object with rows.',
    );
  }
  return Array.isArray(given)
    ? invalidRowsError(
        'returned a promise of an array',
        'If it returns the result of a query, leave out async, because the promise reads all rows first. If it loads an array, let the promise give { rows: array, close: undefined }.',
      )
    : invalidRowsError(
        `returned a promise of ${kindOf(given)} instead of rows`,
        'Let the promise give an object, { rows, close }, with close: undefined when there is nothing to close.',
      );
}

function unreadableRowsError(rows: unknown, given: unknown): Error {
  const problem =
    typeof rows === 'function'
      ? `gave an object whose rows function returned ${kindOf(given)}`
      : `gave an object whose rows are ${kindOf(rows)}`;
  return invalidRowsError(
    problem,
    isPromise(given)
      ? 'Await what you need before you return the object, and let rows be a function that returns an AsyncIterableResult or an array, without async.'
      : 'Let rows be a function that returns an AsyncIterableResult or an array.',
  );
}

/** Calls a function on the first read, reads the rows that it gives, and closes what it opened. */
export class FirstReadRows<Row> extends RowsReader<Row> {
  readonly #readerOf: ReaderOf;
  /** Set until the first read. Also cleared when the caller stops before reading. */
  #getRows: (() => unknown) | undefined;
  #rows: RowsReader<Row> | undefined;
  #close: ((end: RowsEnd) => Promise<void>) | undefined;
  #assertCanRead: (() => void) | undefined;

  constructor(getRows: () => unknown, readerOf: ReaderOf) {
    super();
    this.#getRows = getRows;
    this.#readerOf = readerOf;
  }

  async readAll<Out>(map: (row: Row) => Out, onCloseError?: OnCloseError): Promise<Out[]> {
    const given = this.#callGetRows();
    let rows = this.#readerOf<Row>(given);
    if (rows === undefined) {
      const fromPromise = isPromise(given);
      const opened = fromPromise ? await given : given;
      try {
        rows = this.#accept(opened, fromPromise);
      } catch (error) {
        return this.#endAndThrow(error);
      }
    }
    const assertCanRead = this.#assertCanRead;
    const checkedMap =
      assertCanRead === undefined
        ? map
        : (row: Row): Out => {
            assertCanRead();
            return map(row);
          };
    if (this.#close === undefined) return rows.readAll(checkedMap, onCloseError);
    return this.#readAllAndClose(rows, checkedMap, onCloseError);
  }

  next(): RowResult<Row> | Promise<RowResult<Row>> {
    if (this.#getRows !== undefined) return this.#openAndReadFirst();
    if (this.#rows === undefined) return noMoreRows;
    if (this.#assertCanRead !== undefined) {
      try {
        this.#assertCanRead();
      } catch (error) {
        return this.#stopAndThrow(error);
      }
    }
    return this.#nextOf(this.#rows);
  }

  async stop(): Promise<void> {
    this.#getRows = undefined;
    const rows = this.#rows;
    if (this.#close === undefined) {
      this.#rows = undefined;
      await rows?.stop();
      return;
    }
    try {
      await rows?.stop();
    } catch (error) {
      return this.#endAndThrow(error);
    }
    await this.#end({ outcome: 'stopped' });
  }

  async throw(error: unknown): Promise<RowResult<Row>> {
    this.#getRows = undefined;
    const rows = this.#rows;
    if (rows === undefined) throw error;
    if (this.#close === undefined) {
      // A generator that somebody wrote may catch the error and go on, so its rows are kept until they end.
      return rows.throw(error).then(this.#checkOrEnd, this.#fail);
    }
    try {
      const thrown = await rows.throw(error);
      if (!thrown.done) await rows.stop();
    } catch {
      // The caller gets the first error.
    }
    return this.#endAndThrow(error);
  }

  // Cleared before the call, so that the function runs only once, even when it throws. A second call could send the query twice.
  #callGetRows(): unknown {
    const getRows = this.#getRows;
    this.#getRows = undefined;
    return getRows?.();
  }

  #openAndReadFirst(): RowResult<Row> | Promise<RowResult<Row>> {
    const given = this.#callGetRows();
    const rows = this.#readerOf<Row>(given);
    if (rows !== undefined) {
      this.#rows = rows;
      return this.#nextOf(rows);
    }
    return isPromise(given)
      ? Promise.resolve(given).then((opened) => this.#startReading(opened, true))
      : this.#startReading(given, false);
  }

  #startReading(opened: unknown, fromPromise: boolean): RowResult<Row> | Promise<RowResult<Row>> {
    let rows: RowsReader<Row>;
    try {
      rows = this.#accept(opened, fromPromise);
    } catch (error) {
      return this.#endAndThrow(error);
    }
    this.#rows = rows;
    return this.#nextOf(rows);
  }

  /** Keeps what `opened` says about closing and refusing, and then gets its rows, so that `close` runs when that fails. */
  #accept(opened: unknown, fromPromise: boolean): RowsReader<Row> {
    if (!isOpened(opened)) throw notRowsError(opened, fromPromise);
    if (fromPromise && !('close' in opened)) {
      throw invalidRowsError(
        'returned a promise of an object without close',
        'Add close to the object, a function that closes what was opened for the rows, or undefined when there is nothing to close.',
      );
    }
    const { close, assertCanRead } = opened;
    if (close !== undefined) {
      const closeOpened = (end: RowsEnd) => close.call(opened, end);
      this.#close = closeOpened;
    }
    if (assertCanRead !== undefined) {
      const checkOpened = () => assertCanRead.call(opened);
      this.#assertCanRead = checkOpened;
      checkOpened();
    }
    const given = typeof opened.rows === 'function' ? opened.rows() : opened.rows;
    const rows = this.#readerOf<Row>(given);
    if (rows === undefined) {
      // Nobody waits for this promise any more, and an unhandled rejection would end the process.
      if (given instanceof Promise) given.catch(() => {});
      throw unreadableRowsError(opened.rows, given);
    }
    return rows;
  }

  #nextOf(rows: RowsReader<Row>): RowResult<Row> | Promise<RowResult<Row>> {
    let row: RowResult<Row>;
    try {
      const next = rows.next();
      if (isRowPromise(next)) return Promise.resolve(next).then(this.#checkOrEnd, this.#fail);
      row = next;
    } catch (error) {
      return this.#fail(error);
    }
    return this.#checkOrEnd(row);
  }

  // Checks again, because reading may have become forbidden while the row was on its way.
  readonly #checkOrEnd = (result: RowResult<Row>): RowResult<Row> | Promise<RowResult<Row>> => {
    let done: boolean | undefined;
    try {
      done = result.done;
    } catch (error) {
      // An iterator that somebody wrote may give something that isn't a result.
      return this.#fail(error);
    }
    if (done) {
      if (this.#close !== undefined) {
        return this.#end({ outcome: 'succeeded' }).then(() => noMoreRows);
      }
      this.#rows = undefined;
      return result;
    }
    if (this.#assertCanRead !== undefined) {
      try {
        this.#assertCanRead();
      } catch (error) {
        return this.#stopAndThrow(error);
      }
    }
    return result;
  };

  readonly #fail = (error: unknown): Promise<never> => {
    if (this.#close !== undefined) return this.#endAndThrow(error);
    this.#rows = undefined;
    throw error;
  };

  async #readAllAndClose<Out>(
    rows: RowsReader<Row>,
    map: (row: Row) => Out,
    onCloseError: OnCloseError | undefined,
  ): Promise<Out[]> {
    let mapFailed = false;
    let closeFailure: { readonly error: unknown } | undefined;
    let read: Out[];
    try {
      read = await rows.readAll(
        (row) => {
          try {
            return map(row);
          } catch (error) {
            mapFailed = true;
            throw error;
          }
        },
        (closeError) => {
          closeFailure = { error: closeError };
          onCloseError?.(closeError);
        },
      );
    } catch (error) {
      if (!mapFailed) return this.#endAndThrow(error);
      if (closeFailure !== undefined) {
        return this.#endAndThrow(error, { outcome: 'failed', ...closeFailure });
      }
      return this.#endAndThrow(error, { outcome: 'stopped' }, onCloseError);
    }
    await this.#end({ outcome: 'succeeded' });
    return read;
  }

  /** Ends the rows as when a loop stops, and rejects with `error`, also when ending them fails. */
  async #stopAndThrow(error: unknown): Promise<never> {
    try {
      await this.stop();
    } catch {
      // The caller gets the first error.
    }
    throw error;
  }

  async #endAndThrow(
    error: unknown,
    end: RowsEnd = { outcome: 'failed', error },
    onEndError?: OnCloseError,
  ): Promise<never> {
    await this.#end(end).catch((endError: unknown) => onEndError?.(endError));
    throw error;
  }

  /** Closes what was opened, once, and lets go of everything. */
  async #end(end: RowsEnd): Promise<void> {
    const close = this.#close;
    this.#rows = undefined;
    this.#close = undefined;
    this.#assertCanRead = undefined;
    await close?.(end);
  }
}
