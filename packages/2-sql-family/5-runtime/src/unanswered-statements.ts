import {
  checkAborted,
  type RuntimeLog,
  raceAgainstAbort,
} from '@internal/framework-components/runtime';

const WARN_AFTER_MS = 5000;

// Taken when the module loads, so that a test which installs fake timers later doesn't stop a transaction from beginning. `setImmediate` takes microseconds; a runtime that lacks it waits a millisecond.
const scheduleNextTurn: (run: () => void) => unknown =
  globalThis.setImmediate ?? ((run: () => void) => setTimeout(run, 0));

/** Names a statement in a log without its SQL, which can contain values and isn't logged by default (ADR 024). */
export interface StatementDescription {
  /** The ID that middleware sees as `activity.id`. */
  readonly activityId: string;
  /** The kind of statement, such as `insert`, or `raw-query`. */
  readonly statementKind: string;
  /** The tables that it names, which are unknown for raw SQL. */
  readonly tables: readonly string[];
}

interface SendOptions {
  /** Called only for a warning. */
  readonly describe: () => StatementDescription;
  readonly log: RuntimeLog;
  readonly ctx: { readonly signal?: AbortSignal };
}

/** Tracks one statement on a connection or transaction, from its start until the database has answered it. */
export class TrackedStatement {
  readonly #onAnswer: (statement: TrackedStatement) => void;
  readonly #heldBackBy = new Set<Promise<void>>();
  #reachedDriver = false;

  constructor(onAnswer: (statement: TrackedStatement) => void) {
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

  /** Makes `sendWhenNotHeldBack` wait until `ended` resolves, which is when the transaction that holds the statement back has ended. */
  holdBackUntil(ended: Promise<void>): void {
    this.#heldBackBy.add(ended);
    void ended.then(() => this.#heldBackBy.delete(ended));
  }

  /** Calls `send`, which hands the statement to the driver, as soon as no transaction holds the statement back. Logs a warning that names the statement if that takes longer than five seconds. If the caller aborts `ctx.signal` meanwhile, it rejects with `RUNTIME.ABORTED` at once and never calls `send`. */
  sendWhenNotHeldBack<Answer>(
    send: () => Answer,
    { describe, log, ctx }: SendOptions,
  ): Answer | Promise<Awaited<Answer>> {
    if (this.#heldBackBy.size > 0)
      return this.#sendLater(send, ctx, () => warnOfWait(describe, log));
    this.#reachedDriver = true;
    return send();
  }

  async #sendLater<Answer>(
    send: () => Answer,
    ctx: SendOptions['ctx'],
    warn: () => void,
  ): Promise<Awaited<Answer>> {
    const warning = setTimeout(warn, WARN_AFTER_MS);
    try {
      while (this.#heldBackBy.size > 0)
        await raceAgainstAbort(Promise.all(this.#heldBackBy), ctx.signal, 'stream');
    } finally {
      clearTimeout(warning);
    }
    checkAborted(ctx, 'stream');
    this.#reachedDriver = true;
    return await send();
  }
}

function warnOfWait(describe: SendOptions['describe'], log: RuntimeLog): void {
  try {
    log.warn({
      event: 'runtime.statement.waiting-for-transaction',
      message:
        'A statement has waited 5 seconds, because a transaction began before the statement could be sent to the database. Prisma sends it when that transaction has ended. If the callback of that transaction, or a middleware hook for its end, awaits this statement or something that waits for it, both wait for each other for ever: do not wait for it there, and await each earlier statement before you call transaction(). If the transaction only takes long, there is nothing to do. `statementKind` and `tables` tell which statement waits. For raw SQL, `tables` is empty: there, a middleware can find the statement by `activityId`, which it sees as `activity.id`.',
      ...describe(),
    });
  } catch {
    // This runs in a timer, where the error of a failing logger would end the process.
  }
}

/** The statements sent on one connection or transaction that the database has not answered. */
export class UnansweredStatements {
  readonly #statements = new Set<TrackedStatement>();
  readonly #waits = new Set<{
    readonly statements: Set<TrackedStatement>;
    readonly wake: () => void;
  }>();

  begin(): TrackedStatement {
    const statement = new TrackedStatement(this.#recordAnswer);
    this.#statements.add(statement);
    return statement;
  }

  /**
   * Call this when a transaction is asked for, and tell the driver to begin only when it has resolved. It keeps the statements that were started earlier out of the transaction, where a rollback would undo them although their callers were told that they are done. The exception is a late statement in a transaction that the caller ends by hand.
   *
   * It waits for the answer to each earlier statement that reaches the driver within one turn of the event loop, as statements normally do. It doesn't wait for one that takes longer, a late one: a middleware hook may be delaying that statement until this transaction ends, and both would wait for ever. A codec can make a statement late, too. Anything that a hook or codec awaits outside the queue of microtasks, such as a timer or WebCrypto, can take longer than that turn.
   *
   * The earlier statements are those that are unanswered at the call. Pass `earlier` if something else, such as a hook, has to run between the request for the transaction and this call.
   *
   * `ended` decides what happens to a late statement:
   *
   * - For a transaction that ends when its callback returns, pass a promise that resolves at that end. The late statement is sent after it.
   * - For a transaction that the caller ends with `commit()` or `rollback()`, pass `undefined`. The late statement may run inside the transaction. For how it is finalized then, see {@link StatementParent}. It can't be held back, because a middleware may have opened the transaction for that very statement, and may end the transaction only when the statement is done.
   */
  async prepareForTransaction(
    ended: Promise<void> | undefined,
    earlier = this.statements,
  ): Promise<void> {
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

  get statements(): readonly TrackedStatement[] {
    return [...this.#statements];
  }

  get active(): boolean {
    return this.#statements.size > 0;
  }

  readonly #recordAnswer = (statement: TrackedStatement): void => {
    this.#statements.delete(statement);
    for (const wait of this.#waits) {
      if (!wait.statements.delete(statement) || wait.statements.size > 0) continue;
      this.#waits.delete(wait);
      wait.wake();
    }
  };
}
