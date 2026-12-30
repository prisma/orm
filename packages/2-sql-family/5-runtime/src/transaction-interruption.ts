/** Tells whether a transaction was interrupted before `commit()` or `rollback()` could end it: it timed out, a nested transaction could not be rolled back, or its connection was released or destroyed. Its `commit()` and `rollback()` don't set this. */
export class TransactionInterruption {
  #interrupted = false;
  #stopWaiting: (() => void) | undefined;

  get interrupted(): boolean {
    return this.#interrupted;
  }

  interrupt(): void {
    this.#interrupted = true;
    this.#stopWaiting?.();
  }

  /** Waits for `work`, or until the transaction is interrupted. A transaction has one such wait at a time. */
  async waitUnlessInterrupted(work: Promise<void>): Promise<void> {
    if (this.#interrupted) return;
    const interrupted = new Promise<void>((resolve) => {
      this.#stopWaiting = resolve;
    });
    await Promise.race([work, interrupted]);
    this.#stopWaiting = undefined;
  }
}
