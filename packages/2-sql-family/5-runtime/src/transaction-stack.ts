import type { TransactionActivityRun } from '@internal/framework-components/runtime';
import { invariant } from '@internal/utils/assertions';
import { InterruptionSignal } from './interruption-signal';
import type { SqlMiddlewareContext } from './middleware/sql-middleware';
import type { EndOnDatabase, PlaceOnDatabase, RunningTransaction } from './statement-parent';

export type TransactionState = 'open' | 'commit-failed' | 'committed' | 'rolled-back';

export interface StackEntry extends RunningTransaction {
  readonly name: string | undefined;
  activity: TransactionActivityRun<SqlMiddlewareContext> | undefined;
  commitEnding: Promise<void> | undefined;
  state: TransactionState;
  /** Whether the database runs in this transaction what the driver gets now: from the moment when the driver gets the `BEGIN` or `SAVEPOINT` until it gets the end. */
  running: boolean;
  /** Set while the driver has got the end of this transaction and hasn't answered it. */
  ending: EndOnDatabase | undefined;
  startFailed: boolean;
}

export class TransactionStack {
  readonly interruption = new InterruptionSignal();
  readonly #entries: StackEntry[] = [];
  readonly #endResolvers = new Map<StackEntry, () => void>();
  #savepoints = 0;
  #invalidated = false;

  push(entry: StackEntry): void {
    this.#entries.push(entry);
  }

  pop(): StackEntry {
    const entry = this.#entries.pop();
    invariant(entry !== undefined, 'The transaction stack is empty');
    this.#endResolvers.get(entry)?.();
    this.#endResolvers.delete(entry);
    return entry;
  }

  get top(): StackEntry | undefined {
    return this.#entries.at(-1);
  }

  get placeOnDatabase(): PlaceOnDatabase {
    const running = this.#entries.filter((entry) => entry.running);
    return {
      running: running.at(-1),
      around: running.at(-2),
      // Usually the innermost ends. But after a timeout, a transaction may be rolled back while a `SAVEPOINT` in it is under way.
      ending: this.#entries.find((entry) => entry.ending !== undefined)?.ending,
    };
  }

  includes(entry: StackEntry): boolean {
    return this.#entries.includes(entry);
  }

  /** Resolves when `entry` has been committed or rolled back, or the stack was interrupted. Call it once for an entry. */
  whenEnded(entry: StackEntry): Promise<void> {
    return new Promise((resolve) => this.#endResolvers.set(entry, resolve));
  }

  interrupt(): void {
    this.interruption.markInterrupted();
    for (const recordEnd of this.#endResolvers.values()) recordEnd();
    this.#endResolvers.clear();
  }

  nextSavepointName(): string {
    this.#savepoints += 1;
    return `sp_${this.#savepoints}`;
  }

  invalidate(): void {
    this.#invalidated = true;
    this.interrupt();
  }

  get invalidated(): boolean {
    return this.#invalidated;
  }
}
