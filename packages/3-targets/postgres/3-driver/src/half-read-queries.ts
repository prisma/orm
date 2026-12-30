import { setImmediate as nextTurn } from 'node:timers/promises';
import { resultAfterTransactionClosedError } from '@internal/sql-relational-core/ast';
import type { ClientBase } from 'pg';

/** The queries in a transaction whose rows a caller is still reading through a cursor. Each keeps its client busy, so the end of the transaction closes them first. */
const openQueries = new WeakMap<ClientBase, Set<HalfReadQuery>>();

/** The `COMMIT`, `ROLLBACK`, `RELEASE` and `ROLLBACK TO` that wait for their turn on a client, each as a promise of its answer. A query that gets its turn before one of them was sent before it, so it runs, but closes once its first rows have arrived. */
const waitingEnds = new WeakMap<ClientBase, Set<Promise<void>>>();

export interface TransactionEnding {
  /** Called when its turn on the client has come. */
  readonly turnHasCome: () => void;
  /** Called when the database has answered it, or it has failed. */
  readonly settled: () => void;
}

/** Call this when a statement that ends a transaction or savepoint, such as `COMMIT`, has taken its place in the client's queue. It closes the queries that were sent before that statement, so that the statement doesn't wait for whoever is still reading their rows. An open query is closed at once. A query that still waits for its turn runs, and is closed after its first batch of rows. Call `turnHasCome()` when it is the turn of the ending statement: queries that run after it are left alone. */
export function closeQueriesForTransactionEnd(client: ClientBase): TransactionEnding {
  let settled = () => {};
  const answered = new Promise<void>((resolve) => {
    settled = resolve;
  });
  const waiting = waitingEnds.get(client) ?? new Set();
  waitingEnds.set(client, waiting.add(answered));
  for (const query of openQueries.get(client) ?? []) void query.close(answered);
  return { turnHasCome: () => waiting.delete(answered), settled };
}

/** A query in a transaction that a caller reads in batches of rows, until its transaction ends. */
export class HalfReadQuery {
  readonly #client: ClientBase;
  readonly #closeCursor: () => Promise<void>;
  readonly #freeClient: () => void;
  #lastRead: Promise<unknown> = Promise.resolve();
  #arrivedWhole = false;
  #closing: Promise<void> | undefined;
  #endAnswered: Promise<void> = Promise.resolve();

  constructor(client: ClientBase, closeCursor: () => Promise<void>, freeClient: () => void) {
    this.#client = client;
    this.#closeCursor = closeCursor;
    this.#freeClient = freeClient;
    const queries = openQueries.get(client) ?? new Set();
    openQueries.set(client, queries.add(this));
  }

  /** Whether the end of the transaction has closed the query. The client then belongs to others. */
  get closedByEnd(): boolean {
    return this.#closing !== undefined;
  }

  /** Reads the next rows. After the end, it answers with none when all rows had arrived before, and otherwise rejects, because an empty answer would look as if there were no more. */
  async read<Row>(size: number, read: (size: number) => Promise<Row[]>): Promise<Row[]> {
    if (this.#closing !== undefined) {
      await this.#closing;
      if (this.#arrivedWhole) return [];
      await this.#endAnswered;
      // Lets the runtime record how the transaction ended first: a statement that fails before that makes the outcome of a COMMIT unknown.
      await nextTurn();
      throw resultAfterTransactionClosedError();
    }
    const reading = read(size);
    this.#lastRead = reading.catch(() => undefined);
    const rows = await reading;
    this.#arrivedWhole = rows.length < size;
    const [end] = waitingEnds.get(this.#client) ?? [];
    if (end !== undefined) void this.close(end);
    return rows;
  }

  /** Closes the cursor for the end of the transaction, after the rows that are on their way, and frees the client. */
  close(endAnswered: Promise<void>): Promise<void> {
    if (this.#closing === undefined) {
      this.#endAnswered = endAnswered;
      this.#closing = this.#close();
    }
    return this.#closing;
  }

  /** Resolves when the client is free, once the end of the transaction has closed the query. */
  async closed(): Promise<void> {
    await this.#closing;
  }

  async #close(): Promise<void> {
    this.forget();
    await this.#lastRead;
    await this.#closeCursor().catch(() => undefined);
    this.#freeClient();
  }

  /** For a query that has ended by itself. */
  forget(): void {
    openQueries.get(this.#client)?.delete(this);
  }
}

/** Whether a read was refused because its transaction has ended, also when the connection is gone by then. */
export function isTransactionClosedError(error: unknown): error is Error {
  return error instanceof Error && 'code' in error && error.code === 'RUNTIME.TRANSACTION_CLOSED';
}
