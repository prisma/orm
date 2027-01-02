import { type RuntimeErrorEnvelope, runtimeError } from '@internal/framework-components/runtime';

/** A transaction, or one opened inside it. Only the innermost open level accepts work. */
export class TransactionLevel {
  readonly #outer: TransactionLevel | undefined;
  #inner: TransactionLevel | undefined;
  #ended = false;

  private constructor(outer: TransactionLevel | undefined) {
    this.#outer = outer;
  }

  static outermost(): TransactionLevel {
    return new TransactionLevel(undefined);
  }

  /** Opens a level inside this one, which accepts no work until the new one has called `leave`. */
  enter(): TransactionLevel {
    this.assertAcceptsWork();
    this.#inner = new TransactionLevel(this);
    return this.#inner;
  }

  /** Whether this level, or one around it, has ended. */
  get closed(): boolean {
    return this.#ended || this.#outer?.closed === true;
  }

  get hasOpenInner(): boolean {
    return this.#inner !== undefined;
  }

  end(): void {
    this.#ended = true;
  }

  leave(): void {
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
        'Cannot use a transaction operation after the transaction has ended. This operation was not sent to the database. Consume query results and await execute calls inside the transaction callback.',
        {},
      );
    }
  }

  /** For a result of a statement that this level has accepted. */
  assertResultReadable(): void {
    if (this.closed) {
      throw runtimeError(
        'RUNTIME.TRANSACTION_CLOSED',
        'The transaction ended before the result of this statement was read. The statement may have been sent. It belongs to the transaction, so its changes are stored only if the transaction was stored. Consume query results and await execute calls inside the transaction callback.',
        {},
      );
    }
  }
}

export function transactionSuspendedError(): RuntimeErrorEnvelope {
  const fix =
    'Await every call of transaction() on a transaction before you use that transaction again and before its callback returns. Send what belongs to the inner transaction on the context that its callback receives.';
  return Object.assign(
    runtimeError(
      'RUNTIME.TRANSACTION_SUSPENDED',
      `An inner transaction is still open on this transaction. ${fix}`,
      {},
    ),
    { fix },
  );
}
