import { runtimeError } from '@internal/framework-components/runtime';

/** Carries the same admission deadline from withTransaction into the held connection. */
export const transactionStartDeadline = Symbol('transactionStartDeadline');

/** Waits without abandoning a late driver resource or retaining an abort listener. */
export async function waitForTransactionStart<T>(
  signal: AbortSignal,
  operation: () => Promise<T>,
  discard?: (value: T) => void | Promise<void>,
  check = () => signal.throwIfAborted(),
): Promise<T> {
  let rejectAbort = (_reason: unknown) => {};
  const aborted = new Promise<never>((_, reject) => {
    rejectAbort = reject;
  });
  void aborted.catch(() => undefined);
  const onAbort = () => rejectAbort(signal.reason);
  signal.addEventListener('abort', onAbort, { once: true });
  let pending: Promise<T> | undefined;
  let accepted = false;
  try {
    check();
    pending = operation();
    const value = await Promise.race([pending, aborted]);
    check();
    accepted = true;
    return value;
  } finally {
    signal.removeEventListener('abort', onAbort);
    // A driver or middleware promise cannot always be cancelled. Its late value
    // still has an owner, and neither a late failure nor cleanup replaces expiry.
    if (!accepted && pending !== undefined) void pending.then(discard).catch(() => undefined);
  }
}

export function createTransactionStartDeadline(
  startTimeout: number | null | undefined,
): TransactionStartDeadline | undefined {
  if (startTimeout === undefined || startTimeout === null) return undefined;
  if (!Number.isInteger(startTimeout) || startTimeout < 1 || startTimeout > 2147483647) {
    throw runtimeError(
      'RUNTIME.INVALID_TRANSACTION_START_TIMEOUT',
      'Transaction startTimeout must be an integer between 1 and 2147483647 milliseconds',
      { startTimeout },
    );
  }
  return new TransactionStartDeadline(startTimeout);
}

export class TransactionStartDeadline {
  private readonly controller = new AbortController();
  readonly signal: AbortSignal = this.controller.signal;
  private readonly deadline: number;
  private readonly timer: ReturnType<typeof setTimeout>;
  private stopped = false;

  constructor(private readonly startTimeout: number) {
    this.deadline = performance.now() + startTimeout;
    this.timer = setTimeout(() => this.expire(), startTimeout);
  }

  check(): void {
    if (!this.stopped && performance.now() >= this.deadline) this.expire();
    this.signal.throwIfAborted();
  }

  wait<T>(operation: () => Promise<T>, discard?: (value: T) => void | Promise<void>): Promise<T> {
    return waitForTransactionStart(this.signal, operation, discard, () => this.check());
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private expire(): void {
    if (this.stopped) return;
    this.stop();
    const error = runtimeError(
      'RUNTIME.TRANSACTION_START_TIMEOUT',
      'Transaction startup exceeded its timeout',
      { startTimeout: this.startTimeout },
    );
    this.controller.abort(error);
  }
}
