/**
 * A fully lowered SQL statement ready for a driver to execute: SQL text plus
 * driver-ready (codec-encoded) parameter values. The output of the control
 * adapter's `lowerToExecuteRequest`, handed to a driver via `SqlQueryable.query`
 * or `execute`. Inline-substituted positions (e.g. DDL `DEFAULT`
 * clauses) carry no param; `params` holds the wire values for the `$N`/`?`
 * positions, in order.
 */
export interface PreparedStatementHandle {
  get(): unknown;
  set(value: unknown): void;
}

export interface SqlExecuteRequest {
  readonly sql: string;
  readonly params?: readonly unknown[];
  readonly preparedStatementHandle?: PreparedStatementHandle;
}

export interface PreparedExecuteRequest extends SqlExecuteRequest {
  readonly preparedStatementHandle: PreparedStatementHandle;
}

export interface SqlStatementStats {
  readonly affectedRows: number;
  /**
   * A value the database numbers itself, such as an auto-increment column's, as decimal text. A driver reports it only when the statement changed one row and the database reported a value. It identifies that row only after a one-row insert; after any other statement its value means nothing. A middleware that answers the statement in place of the database may leave it out.
   */
  readonly insertId?: string;
}

export interface SqlExplainResult<Row = Record<string, unknown>> {
  readonly rows: ReadonlyArray<Row>;
}

/** Every row of a result: either all as lists of values, in the order of `columns`, or all as records, as `query()` gives them. A driver answers with records when the client under it can't give lists. The PostgreSQL driver also does when the client has a `query` of its own, because the code behind it may read the rows by name. */
export interface SqlQueryResult {
  /** The column names as the database reports them. A name can repeat; the last value under it counts. When the rows are records, the keys of each row count, and this may be empty. */
  readonly columns: readonly string[];
  readonly rows:
    | ReadonlyArray<readonly unknown[]>
    | ReadonlyArray<Readonly<Record<string, unknown>>>;
}

export type SqlDriverState = 'unbound' | 'connected' | 'closed';

/**
 * A SQL driver never resends a statement after its connection fails (ADR 337). A pooled SQL driver confirms that a pooled database connection which sat idle is alive before it uses it; the Postgres driver checks it itself, and the MySQL and MariaDB drivers through their connector.
 */
export interface SqlDriver<TBinding = void> extends SqlQueryable {
  readonly state?: SqlDriverState;
  /** What a connection this driver opens provides, as its descriptor declares it, such as `['conn.interactiveTransactions']`. A driver that declares none provides none. */
  readonly capabilities?: readonly string[];
  connect(binding: TBinding): Promise<void>;
  acquireConnection(): Promise<SqlConnection>;
  /**
   * The SQL runtime stops waiting for a query once the driver has answered its first row, so it relies on `close()` waiting for every connection the driver has handed out to be released, and for every query stream it has started to finish or be returned, before it releases its resources. The Postgres drivers do this; the SQLite driver does not yet.
   */
  close(): Promise<void>;
}

export interface SqlTransactionOptions {
  readonly isolationLevel?: string | undefined;
}

export interface SqlConnection extends SqlQueryable {
  /**
   * Begins a transaction on this connection's session. Until it commits or rolls back, a statement sent on this connection runs inside it.
   *
   * **To save a round trip,** a caller can set `true` under `Symbol.for('@prisma/begin-with-first-statement')` in `start`. The driver may then hold the `BEGIN` back: it resolves before it has sent the `BEGIN`, and sends it together with the first statement. A driver that doesn't know the key sends the `BEGIN` at once.
   *
   * When the driver held the `BEGIN` back, the transaction says under `Symbol.for('@prisma/held-begin-state')` what became of it:
   *
   * - `'start-not-failed'`: as far as the driver knows, the start has not failed. The SQL runtime treats the transaction as still starting until its first statement is answered.
   * - `'start-failed-nothing-stored'`: the transaction did not start, and nothing of it is stored.
   * - `'start-failed-first-statement-may-be-stored'`: the first statement may have run outside the transaction, where a rollback can't undo it.
   *
   * In the two failed cases, the first statement rejects, and the caller must destroy the connection.
   */
  beginTransaction(start?: SqlTransactionOptions): Promise<SqlTransaction>;
  /**
   * Returns the connection to the pool for reuse. Must only be called when the
   * connection is known to be in a clean, reusable state. If a transaction
   * operation (commit/rollback) failed or the connection is otherwise suspect,
   * call `destroy(reason)` instead.
   */
  release(): Promise<void>;
  /**
   * Evicts the connection so it is never reused. Call this when the
   * connection may be in an indeterminate state (e.g. a failed rollback
   * leaving an open transaction, or a broken socket).
   *
   * Implementations MUST:
   * - Leave the connection retryable if teardown fails, so a follow-up
   *   call can actually dispose of the handle. Calling destroy() or
   *   release() more than once after a successful teardown is caller
   *   error and behaves as the underlying primitive dictates (typically
   *   a thrown error).
   * - Treat `reason` as advisory context only. It may be surfaced to
   *   driver-level observability hooks (e.g. pg-pool's `'release'` event)
   *   but MUST NOT influence eviction behavior and MUST NOT be rethrown.
   * - Dispose of any driver-wide state that depends on this single
   *   connection (e.g. a direct-client driver should close itself, since a
   *   destroyed connection means its one underlying socket is unusable).
   * - Propagate errors raised while tearing down the underlying connection.
   *   The caller has context the driver does not (whether it is already
   *   about to throw a more informative error, whether it is shutting
   *   down, etc.) and is better positioned to decide whether to swallow
   *   or surface the failure.
   */
  destroy(reason?: unknown): Promise<void>;
}

/**
 * A transaction begun on a connection, or a savepoint in one. The database receives statements in the order of the calls: one sent on the transaction or on its connection before `commit()` or `rollback()` is called runs before the `COMMIT` or `ROLLBACK`, or before the `RELEASE` or `ROLLBACK TO` of a savepoint, and one sent after it runs after it. `query()` counts as sent when its first row is requested, and `queryAll()` when it is called. `commit()` and `rollback()` do not wait for a caller that has not read all rows of a query: a driver on which an open query keeps the connection busy closes the query first, and a later read then rejects with {@link resultAfterTransactionClosedError}, never as if there were no more rows. An `INSERT`, `UPDATE` or `DELETE` that returns rows still runs to its end. A `SELECT` does not, also when it calls a function that writes, which a driver cannot see. `commit()` rejects without sending the `COMMIT` when such a write failed on a row that nobody had read; `rollback()` can still be called. Once `commit()` or `rollback()` is called, a driver that sends a failed statement again must not do so for a statement sent before: it would run outside the transaction. `commit()` resolves only when the database reported the commit, and rejects when the database answered by rolling the transaction back.
 */
export interface SqlTransaction extends SqlQueryable {
  commit(): Promise<void>;
  rollback(): Promise<void>;
  savepoint(name: string): Promise<SqlTransaction>;
}

export interface SqlQueryable {
  query<Row = Record<string, unknown>>(request: SqlExecuteRequest): AsyncIterable<Row>;
  /**
   * Sends the statement and answers with every row at once, which costs less than `query()`. The values are the ones `query()` would give, and so are the errors.
   *
   * It returns `undefined`, and has sent nothing, when it can't answer that way, for example because the driver fetches rows through a cursor as they are read. The caller then uses `query()`, as it does with a driver that lacks this method. An object that wraps a queryable passes the method on, because without it everything works but more slowly.
   */
  queryAll?(request: SqlExecuteRequest): Promise<SqlQueryResult> | undefined;
  execute(request: SqlExecuteRequest): Promise<SqlStatementStats>;
  explain?(request: SqlExecuteRequest): Promise<SqlExplainResult>;
}
