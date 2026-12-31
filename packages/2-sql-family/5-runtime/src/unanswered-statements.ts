import type { RuntimeLog } from '@internal/framework-components/runtime';

const WARN_AFTER_MS = 5000;

// Taken when the module loads, so that a test which installs fake timers later doesn't stop a transaction from beginning. `setImmediate` takes microseconds; a runtime that lacks it waits a millisecond.
const scheduleNextTurn: (run: () => void) => unknown =
  globalThis.setImmediate ?? ((run: () => void) => setTimeout(run, 0));

/** One statement sent on a connection or transaction, from its start until the database has answered it. */
export class UnansweredStatement {
  readonly #onAnswer: (statement: UnansweredStatement) => void;
  readonly #heldBackBy = new Set<Promise<void>>();
  #reachedDriver = false;

  constructor(onAnswer: (statement: UnansweredStatement) => void) {
    this.#onAnswer = onAnswer;
  }

  /** Records that the database answered the statement, or that it will not be sent. */
  recordAnswer(): void {
    this.#onAnswer(this);
  }

  /** Whether the driver has received the statement. The driver sends statements in the order in which it receives them, so this one runs before a `BEGIN` or `SAVEPOINT` that comes later. */
  get reachedDriver(): boolean {
    return this.#reachedDriver;
  }

  /** Has the statement wait, when it wants to be sent, until `ended` resolves. */
  holdBackUntil(ended: Promise<void>): void {
    this.#heldBackBy.add(ended);
    void ended.then(() => this.#heldBackBy.delete(ended));
  }

  /** Calls `send`, which hands the statement to the driver, as soon as no transaction holds the statement back. */
  send<Answer>(send: () => Answer, log: RuntimeLog): Answer | Promise<Awaited<Answer>> {
    if (this.#heldBackBy.size > 0) return this.#sendLater(send, log);
    this.#reachedDriver = true;
    return send();
  }

  async #sendLater<Answer>(send: () => Answer, log: RuntimeLog): Promise<Awaited<Answer>> {
    const warning = setTimeout(() => {
      log.warn({
        event: 'runtime.statement.waiting-for-nested-transaction',
        message:
          'A statement has waited 5 seconds for a nested transaction to end that began before the statement was sent. If the code in the nested transaction awaits this statement, neither goes on. Await the statement before you begin the nested transaction.',
      });
    }, WARN_AFTER_MS);
    try {
      while (this.#heldBackBy.size > 0) await Promise.all(this.#heldBackBy);
    } finally {
      clearTimeout(warning);
    }
    this.#reachedDriver = true;
    return await send();
  }
}

/** The statements sent on one connection or transaction that the database has not answered. */
export class UnansweredStatements {
  readonly #statements = new Set<UnansweredStatement>();
  readonly #waits = new Set<{
    readonly statements: Set<UnansweredStatement>;
    readonly wake: () => void;
  }>();

  begin(): UnansweredStatement {
    const statement = new UnansweredStatement(this.#recordAnswer);
    this.#statements.add(statement);
    return statement;
  }

  /**
   * Keeps the statements that are unanswered now out of a transaction that is about to begin, where a rollback would undo them although their callers were told that they are done. Call it when the transaction is asked for, and tell the driver to begin only when it has resolved.
   *
   * The transaction waits until these statements are answered. But it can't wait for one that something else keeps from the driver, because that may be a middleware hook which waits for this transaction. A statement normally reaches the driver within one turn of the event loop. One that hasn't is sent after the transaction has ended.
   *
   * `ended` resolves when a transaction with a callback has ended. It is `undefined` for one that the caller ends with `commit()` or `rollback()`. There, a statement that is late runs inside the transaction. A middleware may have opened it in a hook to put its statement into it, and ends it only after the statement.
   */
  async settleBefore(ended: Promise<void> | undefined): Promise<void> {
    const earlier = [...this.#statements];
    const unanswered = () => earlier.filter((statement) => this.#statements.has(statement));
    if (earlier.some((statement) => !statement.reachedDriver))
      await new Promise<void>((resolve) => scheduleNextTurn(resolve));
    for (;;) {
      const waitFor = unanswered().filter((statement) => statement.reachedDriver);
      if (waitFor.length === 0) break;
      await new Promise<void>((wake) => this.#waits.add({ statements: new Set(waitFor), wake }));
    }
    if (ended !== undefined) for (const statement of unanswered()) statement.holdBackUntil(ended);
  }

  get active(): boolean {
    return this.#statements.size > 0;
  }

  readonly #recordAnswer = (statement: UnansweredStatement): void => {
    this.#statements.delete(statement);
    for (const wait of this.#waits) {
      if (!wait.statements.delete(statement) || wait.statements.size > 0) continue;
      this.#waits.delete(wait);
      wait.wake();
    }
  };
}
