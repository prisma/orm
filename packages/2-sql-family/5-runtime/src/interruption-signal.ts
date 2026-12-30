/** Says that a transaction can send nothing more although nobody ended it properly: it timed out, `db.transaction()` could not roll it back, a nested transaction could not be rolled back, or its connection was released or destroyed. A transaction that ends with `commit()` or `rollback()` as usual never sets it. */
export class InterruptionSignal {
  #interrupted = false;
  #stopWaiting: (() => void) | undefined;

  get interrupted(): boolean {
    return this.#interrupted;
  }

  markInterrupted(): void {
    this.#interrupted = true;
    this.#stopWaiting?.();
  }

  /** Waits for `work`, or until the transaction is interrupted. It resolves in both cases, so check `interrupted` afterwards. Start no second wait while one is pending: an interruption ends only the latest. */
  async waitUntilDoneOrInterrupted(work: Promise<void>): Promise<void> {
    if (this.#interrupted) return;
    const interrupted = new Promise<void>((resolve) => {
      this.#stopWaiting = resolve;
    });
    await Promise.race([work, interrupted]);
    this.#stopWaiting = undefined;
  }
}
