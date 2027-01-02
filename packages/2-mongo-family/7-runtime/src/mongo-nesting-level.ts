import { type RuntimeErrorEnvelope, runtimeError } from '@internal/framework-components/runtime';

/** A transaction, or one opened inside it. Only the innermost open level accepts work. */
export class NestingLevel {
  readonly #outer: NestingLevel | undefined;
  #inner: NestingLevel | undefined;
  #ended = false;

  private constructor(outer: NestingLevel | undefined) {
    this.#outer = outer;
  }

  static outermost(): NestingLevel {
    return new NestingLevel(undefined);
  }

  /** Opens a level inside this one, which accepts no work until the new one has called `resumeOuter`. */
  enter(): NestingLevel {
    this.assertAcceptsWork();
    this.#inner = new NestingLevel(this);
    return this.#inner;
  }

  /** Whether this level, or one around it, has ended. */
  get closed(): boolean {
    return this.#ended || this.#outer?.closed === true;
  }

  get #outermostClosed(): boolean {
    return this.#outer === undefined ? this.#ended : this.#outer.#outermostClosed;
  }

  get hasOpenInner(): boolean {
    return this.#inner !== undefined;
  }

  end(): void {
    this.#ended = true;
  }

  /** Lets the level around this one accept work again. */
  resumeOuter(): void {
    if (this.#outer !== undefined) this.#outer.#inner = undefined;
  }

  assertAcceptsWork(): void {
    this.assertOpen();
    if (this.#inner !== undefined) throw transactionSuspendedError();
  }

  /** For a statement that this level has accepted already. It may still be sent while an inner level is open. */
  assertOpen(): void {
    if (this.closed) {
      throw runtimeError(
        'RUNTIME.TRANSACTION_CLOSED',
        this.#outermostClosed
          ? 'Cannot use a transaction operation after the transaction has ended. This operation was not sent to the database. Consume query results and await execute calls inside the transaction callback.'
          : 'This inner transaction has ended, so this operation was not sent to the database. Consume query results and await execute calls inside the callback of the inner transaction. After it, use the context of the transaction around it.',
        {},
      );
    }
  }

  assertResultReadable(): void {
    if (this.closed) {
      throw runtimeError(
        'RUNTIME.TRANSACTION_CLOSED',
        `The ${this.#outermostClosed ? 'transaction' : 'inner transaction'} ended before the result of this statement was read. The statement may have been sent. It belongs to the transaction, so its changes are stored only if the transaction was stored. Consume query results and await execute calls inside the transaction callback.`,
        {},
      );
    }
  }
}

function suspendedError(what: string, fix: string): RuntimeErrorEnvelope {
  return Object.assign(runtimeError('RUNTIME.TRANSACTION_SUSPENDED', `${what} ${fix}`, {}), {
    fix,
  });
}

function transactionSuspendedError(): RuntimeErrorEnvelope {
  return suspendedError(
    'An inner transaction is still open, so a call on the transaction around it was not sent.',
    'Inside the callback of the inner transaction, use the context that this callback receives. Outside it, await the inner transaction() call before you use the outer context again. Two inner transactions cannot run at the same time.',
  );
}

/** For a callback that returned before an inner transaction had settled. */
export function innerTransactionLeftOpenError(): RuntimeErrorEnvelope {
  return suspendedError(
    'The callback returned while an inner transaction was still open.',
    'Await every inner transaction() call before the callback returns.',
  );
}
