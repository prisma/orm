/** The point from which a transaction can send nothing more: it timed out or was invalidated, or its connection was released or destroyed. Reaching it ends a wait that would otherwise outlive the transaction. */
export class TransactionEnd {
  #reached = false;
  #stopWaiting: (() => void) | undefined;

  get reached(): boolean {
    return this.#reached;
  }

  reach(): void {
    this.#reached = true;
    this.#stopWaiting?.();
  }

  /** Waits for `work`, or until the end is reached. A transaction has one such wait at a time. */
  async orElse(work: Promise<void>): Promise<void> {
    if (this.#reached) return;
    const reached = new Promise<void>((resolve) => {
      this.#stopWaiting = resolve;
    });
    await Promise.race([work, reached]);
    this.#stopWaiting = undefined;
  }
}
