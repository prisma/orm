import type { Readable } from 'node:stream';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { resultAfterTransactionClosedError } from '@internal/sql-relational-core/ast';
import { isQueryInterrupted } from '../normalize-error';
import type { CancelOutcome } from './canceller';

/** How many rows of a stopped result the driver keeps for its reader while it waits for the end. A small result often arrives whole in that time. */
const KEPT_ROWS = 1000;

/** A `COMMIT`, `ROLLBACK`, `RELEASE` or `ROLLBACK TO` that waits for its turn on a client, behind the streams it stops. */
export interface TransactionEnding {
  /** Settles when the server has answered it, or it has failed. */
  readonly answered: Promise<void>;
  /** The error of a write that it stopped, which nobody had been told of. */
  failure: unknown;
}

/** What became of a stream that somebody stopped before its reader had read the end. */
export interface StoppedStream {
  readonly cancel: CancelOutcome;
  /** Whether the server gave up the statement because of the cancel. */
  readonly interrupted: boolean;
  /** The error that the result ended with. For a read, not the one that the cancel caused. */
  readonly error: unknown;
}

export interface RowStreamOptions {
  readonly rows: Readable & { close?: () => void };
  /** Whether the statement may write. It then runs to its end, because a cancelled statement leaves nothing it wrote. */
  readonly mayWrite: boolean;
  readonly cancel: () => Promise<CancelOutcome>;
  /** Runs once, when a stopped stream has ended and its client is still taken. */
  readonly onStopped: (stopped: StoppedStream) => Promise<void>;
  /** Gives the client to the next statement. */
  readonly freeClient: () => void;
}

/**
 * The rows of a statement that runs while they are read. It is the only one that reads from the package's stream or listens to it, because an end alone doesn't say that all went well: the package first reports the error of a late row as an event, and then ends the stream like any other.
 *
 * Its reader may never read to the end. So others can stop it: the end of its transaction, and the release or destruction of its connection. Whoever comes first, all get the same stop, because a second cancel could reach the next statement on the connection. The reader still gets every row of a result that arrived whole. Otherwise it gets an error, never an end that would look as if there were no more rows.
 */
export class RowStream {
  readonly #options: RowStreamOptions;
  readonly #ended: Promise<void>;
  #settle: () => void = () => {};
  #hasEnded = false;
  /** Whether the reader has been told the end or an error. Node reports the end already when the last row is read. */
  #readerIsDone = false;
  #failed: { readonly error: unknown } | undefined;
  #lastRead: Promise<unknown> = Promise.resolve();
  #kept: unknown[] | undefined;
  #isCut = false;
  #stopping: Promise<StoppedStream> | undefined;
  #cancelling: Promise<CancelOutcome> | undefined;
  #refusal: (() => Promise<Error>) | undefined;
  #refused: Error | undefined;
  #wakeReader: () => void = () => {};

  constructor(options: RowStreamOptions) {
    this.#options = options;
    this.#ended = new Promise((resolve) => {
      this.#settle = resolve;
    });
    const { rows } = options;
    rows.on('error', (error: unknown) => {
      this.#failed ??= { error: error ?? new Error('The connection was closed') };
      this.#advance();
    });
    rows.on('end', () => this.#end());
    rows.on('close', () => {
      if (!this.#hasEnded) this.#failed ??= { error: new Error('The connection was closed') };
      this.#end();
    });
    rows.on('readable', () => this.#advance());
  }

  /** Whether `error` is the one that tells the reader that somebody else ended the result. */
  refusedWith(error: unknown): boolean {
    return error !== undefined && error === this.#refused;
  }

  get isStopped(): boolean {
    return this.#stopping !== undefined;
  }

  next(): Promise<IteratorResult<unknown>> {
    const reading = this.#read();
    this.#lastRead = reading.catch(() => undefined);
    return reading;
  }

  async #read(): Promise<IteratorResult<unknown>> {
    while (true) {
      if (this.#kept !== undefined && this.#kept.length > 0) {
        return { done: false, value: this.#kept.shift() };
      }
      if (this.#stopping === undefined) {
        const row: unknown = this.#options.rows.read();
        if (row !== null) return { done: false, value: row };
        if (this.#failed !== undefined) this.#end();
      }
      if (this.#hasEnded) return this.#finish();
      await new Promise<void>((resolve) => {
        this.#wakeReader = resolve;
      });
    }
  }

  async #finish(): Promise<IteratorResult<unknown>> {
    this.#readerIsDone ||= this.#stopping === undefined;
    const stopped = await this.#stopping;
    const error = stopped === undefined ? this.#failed?.error : stopped.error;
    if (error !== undefined && !stopped?.interrupted) throw error;
    if (this.#isCut) {
      this.#refused = await this.#refusal?.();
      if (this.#refused !== undefined) throw this.#refused;
    }
    return { done: true, value: undefined };
  }

  /** Stops the stream for a reader that reads no further. */
  stopForReader(): Promise<StoppedStream> {
    return this.#stop({ keeps: false, cancelsWrites: false });
  }

  /** Stops the stream for the end of its transaction, after the row that its reader waits for. The client is free when this resolves. */
  async stopForEnd(ending: TransactionEnding): Promise<void> {
    await this.#lastRead;
    if (this.#readerIsDone) return;
    const refuse = async () => {
      await ending.answered;
      // Lets the runtime record how the transaction ended first: a statement that fails before that makes the outcome of a COMMIT unknown.
      await nextTurn();
      return resultAfterTransactionClosedError();
    };
    this.#refusal ??= refuse;
    const { error } = await this.#stop({ keeps: true, cancelsWrites: false });
    if (this.#options.mayWrite) ending.failure ??= error;
    this.#options.freeClient();
  }

  /** Stops the stream because its connection is given back or closed. Its reader then gets `refusal`. With `cancelsWrites`, it also cancels a write whose rest is already being read for somebody who stopped it before. */
  stopForRelease(refusal: Error, { cancelsWrites }: { readonly cancelsWrites: boolean }) {
    const refuse = async () => refusal;
    this.#refusal ??= refuse;
    if (cancelsWrites && this.#stopping !== undefined) this.#cancelUnlessArrived();
    return this.#stop({ keeps: true, cancelsWrites });
  }

  /** The error of a stopped stream that whoever stopped it has to report: that of a write. What a read would have failed with, only its reader wants to know. */
  failureOf({ error }: StoppedStream): unknown {
    return this.#options.mayWrite ? error : undefined;
  }

  #stop(how: { readonly keeps: boolean; readonly cancelsWrites: boolean }): Promise<StoppedStream> {
    this.#stopping ??= this.#stopNow(how);
    return this.#stopping;
  }

  async #stopNow({
    keeps,
    cancelsWrites,
  }: {
    readonly keeps: boolean;
    readonly cancelsWrites: boolean;
  }): Promise<StoppedStream> {
    const { mayWrite, onStopped } = this.#options;
    this.#kept = [];
    if (keeps) this.#takeOver(Number.POSITIVE_INFINITY);
    else this.#cut();
    // Once #stopping is set, #advance takes the rows that still arrive.
    await undefined;
    if (!mayWrite || cancelsWrites) this.#cancelUnlessArrived();
    this.#advance();
    await this.#ended;
    const cancelled = (await this.#cancelling) ?? 'unsent';
    const interrupted = cancelled !== 'unsent' && isQueryInterrupted(this.#failed?.error);
    if (interrupted) this.#isCut = true;
    const stopped: StoppedStream = {
      cancel: cancelled,
      interrupted,
      error: interrupted && !mayWrite ? undefined : this.#failed?.error,
    };
    await onStopped(stopped);
    return stopped;
  }

  /** Sends one cancel at most, and none for a result that has arrived: it could only reach the next statement. */
  #cancelUnlessArrived(): void {
    if (this.#hasEnded || this.#failed !== undefined || resultReceived(this.#options.rows)) return;
    this.#cancelling ??= this.#options.cancel();
  }

  /** Reads what has arrived of a stopped stream, and wakes the reader, who may wait for it. */
  #advance(): void {
    if (this.#stopping !== undefined) {
      this.#takeOver(KEPT_ROWS);
      if (this.#failed !== undefined || resultReceived(this.#options.rows)) this.#end();
    }
    this.#wakeReader();
  }

  #takeOver(limit: number): void {
    const { rows } = this.#options;
    for (let row: unknown = rows.read(); row !== null; row = rows.read()) {
      if (this.#isCut) continue;
      if ((this.#kept?.length ?? 0) < limit) this.#kept?.push(row);
      else this.#cut();
    }
  }

  /** From here on, the rows are dropped. The package then doesn't build them any more. */
  #cut(): void {
    this.#isCut = true;
    this.#options.rows.close?.();
  }

  #end(): void {
    this.#hasEnded = true;
    this.#settle();
    this.#wakeReader();
  }
}

/** Whether the package has received the end of the result, so that any rows nobody has read are already in the stream's buffer. The package pushes the end of the stream when MySQL's last packet arrives; Node records that in `_readableState.ended`, and its public API reports the end only after every row has been read. */
function resultReceived(rows: Readable): boolean {
  const state: unknown = '_readableState' in rows ? rows._readableState : undefined;
  return typeof state === 'object' && state !== null && 'ended' in state && state.ended === true;
}
