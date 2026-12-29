import { setImmediate as nextTurn } from 'node:timers/promises';
import { resultAfterTransactionClosedError } from '@internal/sql-relational-core/ast';
import type { ClientBase } from 'pg';
import { driverError } from './driver-error';

/** The queries on a connection or in a transaction whose rows a caller is still reading through a cursor. Each keeps its client busy, so the end of the transaction, or the release of the connection, closes them first. */
const openQueries = new WeakMap<ClientBase, Set<HalfReadQuery>>();

/** What closes a query before its reader has read the end. */
interface QueryEnd {
  /** The error that the reader then gets. */
  readonly refusal: () => Promise<Error>;
  /** The error of the `COMMIT` that a query outside a transaction needs, which nobody else is told of. */
  failure?: unknown;
}

/** The ends that wait for their turn on a client. A query that gets its turn before one of them was sent before it, so it runs, but closes once its first rows have arrived. */
const waitingEnds = new WeakMap<ClientBase, Set<QueryEnd>>();

export interface TransactionEnding {
  /** Called when its turn on the client has come. */
  readonly turnHasCome: () => void;
  /** Called when the database has answered it, or it has failed. */
  readonly settled: () => void;
}

/** Closes the queries that callers are still reading on the client, so that an end that has taken its place behind them does not wait for those callers. */
function closeQueries(client: ClientBase, end: QueryEnd): () => void {
  const waiting = waitingEnds.get(client) ?? new Set();
  waitingEnds.set(client, waiting.add(end));
  for (const query of openQueries.get(client) ?? []) void query.close(end);
  return () => waiting.delete(end);
}

/** Closes the queries that callers are still reading, for a `COMMIT`, `ROLLBACK`, `RELEASE` or `ROLLBACK TO`. */
export function closeHalfReadQueries(client: ClientBase): TransactionEnding {
  let settled = () => {};
  const answered = new Promise<void>((resolve) => {
    settled = resolve;
  });
  const refusal = async () => {
    await answered;
    // Lets the runtime record how the transaction ended first: a statement that fails before that makes the outcome of a COMMIT unknown.
    await nextTurn();
    return resultAfterTransactionClosedError();
  };
  return { turnHasCome: closeQueries(client, { refusal }), settled };
}

/** Closes the queries that callers are still reading on a connection that is being released, and runs `release` when the client is free. Rejects when a write among them could not be committed. */
export async function releaseAfterHalfReadQueries(
  client: ClientBase,
  turn: Promise<() => void>,
  release: () => void,
): Promise<void> {
  const end: QueryEnd = {
    refusal: async () =>
      driverError(
        'DRIVER.NOT_CONNECTED',
        'Postgres connection was released before all rows of this query were read.',
      ),
  };
  const turnHasCome = closeQueries(client, end);
  const releaseLock = await turn;
  turnHasCome();
  try {
    release();
  } finally {
    releaseLock();
  }
  if (end.failure !== undefined) throw end.failure;
}

/** A query on a connection or in a transaction that a caller reads in batches of rows, until one of the two ends. */
export class HalfReadQuery {
  readonly #client: ClientBase;
  readonly #closeCursor: () => Promise<void>;
  readonly #commit: () => Promise<void>;
  readonly #freeClient: () => void;
  #lastRead: Promise<unknown> = Promise.resolve();
  #arrivedWhole = false;
  #closing: Promise<void> | undefined;
  #refusal: Promise<Error> | undefined;

  constructor(
    client: ClientBase,
    closeCursor: () => Promise<void>,
    commit: () => Promise<void>,
    freeClient: () => void,
  ) {
    this.#client = client;
    this.#closeCursor = closeCursor;
    this.#commit = commit;
    this.#freeClient = freeClient;
    const queries = openQueries.get(client) ?? new Set();
    openQueries.set(client, queries.add(this));
  }

  /** Whether the end of the transaction or connection has closed the query. The client then belongs to others. */
  get closedByEnd(): boolean {
    return this.#closing !== undefined;
  }

  /** Reads the next rows. After the end, it answers with none when all rows had arrived before, and otherwise rejects, because an empty answer would look as if there were no more. */
  async read<Row>(size: number, read: (size: number) => Promise<Row[]>): Promise<Row[]> {
    if (this.#closing !== undefined) {
      await this.#closing;
      if (this.#arrivedWhole) return [];
      throw await this.#refusal;
    }
    const reading = read(size);
    this.#lastRead = reading.catch(() => undefined);
    const rows = await reading;
    this.#arrivedWhole = rows.length < size;
    const [end] = waitingEnds.get(this.#client) ?? [];
    if (end !== undefined) void this.close(end);
    return rows;
  }

  /** Closes the cursor for the end of the transaction or connection, after the rows that are on their way, and frees the client. */
  close(end: QueryEnd): Promise<void> {
    if (this.#closing === undefined) {
      this.#refusal = end.refusal();
      this.#closing = this.#close(end);
    }
    return this.#closing;
  }

  /** Resolves when the client is free, once the end of the transaction or connection has closed the query. */
  async closed(): Promise<void> {
    await this.#closing;
  }

  async #close(end: QueryEnd): Promise<void> {
    this.forget();
    await this.#lastRead;
    await this.#closeCursor().catch(() => undefined);
    await this.#commit().catch((error: unknown) => {
      end.failure ??= error;
    });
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
