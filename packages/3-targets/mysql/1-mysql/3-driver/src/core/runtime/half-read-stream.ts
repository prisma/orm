import type { Readable } from 'node:stream';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { resultAfterTransactionClosedError } from '@internal/sql-relational-core/ast';

/**
 * Whether the package has received the end of the result, so that any rows the caller has not read are already in the stream's buffer. The package pushes the end of the stream when MySQL's last packet arrives; Node records that in `_readableState.ended`, and its public API reports the end only after the caller has read every row.
 */
export function resultReceived(rows: Readable): boolean {
  const state: unknown = '_readableState' in rows ? rows._readableState : undefined;
  return typeof state === 'object' && state !== null && 'ended' in state && state.ended === true;
}

/** A `COMMIT`, `ROLLBACK`, `RELEASE` or `ROLLBACK TO` that waits for its turn on a client, behind the streams it closes. */
export interface TransactionEnding {
  /** Settles when the server has answered it, or it has failed. */
  readonly answered: Promise<void>;
  /** The error of a write that failed on a row which nobody had read when the stream was closed. */
  failure: unknown;
}

/** A stream of rows that a caller reads, until the end of its transaction closes it. */
export class HalfReadStream {
  readonly #rows: Readable;
  readonly #read: () => Promise<IteratorResult<unknown>>;
  readonly #stop: () => Promise<unknown>;
  readonly #freeClient: () => void;
  #lastRead: Promise<unknown> = Promise.resolve();
  #settled = false;
  #arrivedWhole = false;
  #failure: unknown;
  #kept: unknown[] = [];
  #closing: Promise<void> | undefined;
  #stopping: Promise<unknown> | undefined;
  #ending: TransactionEnding | undefined;

  /** `stop` ends the statement and drops the rest of its rows, and resolves with the error of a write that failed meanwhile. */
  constructor(
    rows: Readable,
    read: () => Promise<IteratorResult<unknown>>,
    stop: () => Promise<unknown>,
    freeClient: () => void,
  ) {
    this.#rows = rows;
    this.#read = read;
    this.#stop = stop;
    this.#freeClient = freeClient;
  }

  /** Whether the end of the transaction has closed the stream. The client then belongs to others. */
  get closedByEnd(): boolean {
    return this.#closing !== undefined;
  }

  /** Reads the next row. After the end of the transaction, it gives the rows of a result that had arrived whole, and otherwise rejects, because an end would look as if there were no more rows. */
  async next(): Promise<IteratorResult<unknown>> {
    if (this.#closing !== undefined) {
      await this.#closing;
      if (this.#failure !== undefined) throw this.#failure;
      if (!this.#arrivedWhole) {
        await this.#ending?.answered;
        // Lets the runtime record how the transaction ended first: a statement that fails before that makes the outcome of a COMMIT unknown.
        await nextTurn();
        throw resultAfterTransactionClosedError();
      }
      return this.#kept.length > 0
        ? { done: false, value: this.#kept.shift() }
        : { done: true, value: undefined };
    }
    const reading = this.#read();
    this.#lastRead = reading.then(
      ({ done }) => {
        if (done) this.#settled = this.#arrivedWhole = true;
      },
      () => {
        this.#settled = true;
      },
    );
    return reading;
  }

  /** Ends the statement and drops the rest of its rows. Whoever asks first, a caller that stops reading, the end of the transaction or the release of the connection, the others get the same stop: a second cancel could reach the next statement on the connection. Resolves with the error of a write that failed on a row nobody had read. */
  stop(): Promise<unknown> {
    this.#stopping ??= this.#stop();
    return this.#stopping;
  }

  /** Closes the stream for the end of the transaction, after the row that is on its way, and frees the client. */
  close(ending: TransactionEnding): Promise<void> {
    if (this.#closing === undefined) {
      this.#ending = ending;
      this.#closing = this.#close(ending);
    }
    return this.#closing;
  }

  /** Resolves when the client is free, once the end of the transaction has closed the stream. */
  async closed(): Promise<void> {
    await this.#closing;
  }

  async #close(ending: TransactionEnding): Promise<void> {
    try {
      await this.#lastRead;
      if (this.#settled) return;
      if (resultReceived(this.#rows)) {
        this.#arrivedWhole = true;
        for (let row = this.#rows.read(); row !== null; row = this.#rows.read()) {
          this.#kept.push(row);
        }
      }
      this.#failure = await this.stop();
      ending.failure ??= this.#failure;
    } finally {
      this.#freeClient();
    }
  }
}

/** Whether a read was refused because its transaction has ended. */
export function isTransactionClosedError(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'RUNTIME.TRANSACTION_CLOSED';
}
