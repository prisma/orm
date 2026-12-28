import type { SessionSettings } from '@internal/framework-components/components';
import { SqlConnectionError, SqlQueryError } from '@internal/sql-errors';
import type {
  BufferedQueryRows,
  PreparedStatementHandle,
  SqlConnection,
  SqlDriver,
  SqlDriverState,
  SqlExecuteRequest,
  SqlExplainResult,
  SqlQueryable,
  SqlStatementStats,
  SqlTransaction,
  SqlTransactionOptions,
} from '@internal/sql-relational-core/ast';
import { validatePostgresIsolationLevel } from '@internal/target-postgres/transaction-isolation';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { suppressIdleConnectionErrors } from '@internal/utils/suppress-idle-connection-errors';
import {
  type Client,
  type ClientBase,
  type QueryResult as PgQueryResult,
  Pool,
  type PoolClient,
  type Pool as PoolType,
  type QueryConfig,
  type QueryResultRow,
} from 'pg';
import Cursor from 'pg-cursor';
import { callbackToPromise } from './callback-to-promise';
import { type DriverRuntimeError, driverError } from './driver-error';
import {
  FastPreparedQuery,
  type FastPreparedQueryResult,
  prepareFastBindValues,
  supportsFastPreparedQuery,
} from './fast-prepared-query';
import { livenessCheckLimits, type PoolLastUse, poolLastUse } from './liveness-check';
import { NamedCursor } from './named-cursor';
import {
  isPostgresError,
  normalizePgClientError,
  normalizePgConnectFailure,
} from './normalize-error';
import {
  destroySocket,
  hasLostConnection,
  hasStartedConnecting,
  markClientAbandoned,
  watchClientLoss,
} from './pg-client-state';
import { serverTextTypes } from './server-text-types';
import { createPgPool, SessionSettingsGuard } from './session-settings';
import { timedStatement } from './timed-statement';

export type QueryResult<T extends QueryResultRow = QueryResultRow> = PgQueryResult<T>;

/**
 * Concurrency contract: the driver serializes queries per physical client, so
 * overlapping calls on a `pgClient` binding, a pinned connection, or a
 * transaction handle run strictly sequentially in FIFO order. Pool bindings
 * run each driver-level call on its own pool client and are unaffected.
 *
 * Lock lifetime: buffered execution (cursors disabled) locks the client only
 * while fetching; row iteration is lock-free, so a nested query on the same
 * client inside `for await` works. Cursor-enabled streams hold the lock for
 * the stream's entire lifetime — a nested query on the same client inside
 * stream iteration deadlocks, exactly as under pg@8's queue.
 */
export type PostgresBinding =
  | { readonly kind: 'url'; readonly url: string }
  | {
      readonly kind: 'pgPool';
      readonly pool: PoolType;
      /** Whether the driver ends the pool on close. False for a pool the caller supplied. */
      readonly ownedByDriver: boolean;
    }
  | {
      readonly kind: 'pgClient';
      readonly client: Client;
      /** Whether the driver ends the client on close. False for a client the caller supplied. */
      readonly ownedByDriver: boolean;
    };

export interface PostgresCursorOptions {
  readonly batchSize?: number;
  readonly disabled?: boolean;
}

interface PostgresDriverOptions {
  readonly connect:
    | { readonly client: Client; readonly ownedByDriver: boolean }
    | { readonly pool: PoolType; readonly ownedByDriver: boolean };
  readonly cursor?: PostgresCursorOptions | undefined;
  /**
   * Use server-side prepared statements for `query()` requests with a
   * prepared-statement handle. Default
   * `true`. Set `false` when running behind a transaction-mode pooler that
   * does not support session-scoped prepared statements (e.g. PgBouncer
   * transaction mode).
   */
  readonly preparedStatements?: boolean | undefined;
  /** The session settings the stack's target declares, which the driver ensures on every connection it uses. */
  readonly sessionSettings?: SessionSettings | undefined;
}

export type PostgresDriverCreateOptions = Omit<PostgresDriverOptions, 'connect'>;

const DEFAULT_BATCH_SIZE = 100;
const DEFAULT_PREPARED_STATEMENTS = true;

type CursorOptions =
  | { readonly cursorDisabled: true }
  | { readonly cursorBatchSize: number; readonly cursorDisabled: false };

interface HandleAllocator {
  mint(): string;
}

function createHandleAllocator(): HandleAllocator {
  // Driver-scoped so a single PreparedStatement reused across multiple
  // Connections/Transactions of the same driver always sees one handle.
  let next = 1;
  return {
    mint: () => `pn_${next++}`,
  };
}

type ConnectionOptions = CursorOptions & {
  readonly preparedStatementsEnabled: boolean;
  readonly handleAllocator: HandleAllocator;
};

function buildConnectionOptions(options: PostgresDriverOptions): ConnectionOptions {
  const cursorOptions: CursorOptions = options.cursor?.disabled
    ? { cursorDisabled: true }
    : {
        cursorBatchSize: options.cursor?.batchSize ?? DEFAULT_BATCH_SIZE,
        cursorDisabled: false,
      };
  return {
    ...cursorOptions,
    preparedStatementsEnabled: options.preparedStatements ?? DEFAULT_PREPARED_STATEMENTS,
    handleAllocator: createHandleAllocator(),
  };
}

/** Reads the normalized error that runExecute and runQuery throw; a raw pg error is never stale. */
function isStalePreparedStatementError(error: unknown): boolean {
  if (!SqlQueryError.is(error)) {
    return false;
  }
  const code = error.sqlState;
  // 26000 — invalid_sql_statement_name (server lost the named statement,
  //         e.g. after DEALLOCATE ALL).
  // 0A000 — cached plan invalidated by DDL (row shape changed).
  return code === '26000' || code === '0A000';
}

class AsyncMutex {
  #queue = Promise.resolve();

  async lock(): Promise<() => void> {
    const previous = this.#queue;
    let releaseLock: (() => void) | undefined;
    this.#queue = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    await previous;
    return () => {
      releaseLock?.();
      releaseLock = undefined;
    };
  }
}

// One query in flight per physical client: pg@9 removes pg@8's internal query
// queue and throws when a query is sent while another is running, so the
// driver owns FIFO serialization. Held for exactly as long as the client is
// busy: a buffered fetch or transaction boundary statement locks only its own
// await, while a cursor stream span locks BEGIN…COMMIT wholesale (the cursor
// occupies the connection for its entire lifetime), which also keeps
// concurrent streams on a shared client from interleaving their wraps.
const clientQueryLocks = new WeakMap<object, AsyncMutex>();

const clientStreams = new WeakMap<ClientBase, Set<() => Promise<void>>>();

type StatementFailure = SqlQueryError | SqlConnectionError;

const firstFailureSinceLastSuccess = new WeakMap<ClientBase, StatementFailure>();

const IN_FAILED_SQL_TRANSACTION = '25P02';

function clearFailureUnlessEmptyStatement(client: ClientBase, result: PgQueryResult): void {
  const answeredEvenWhenAborted = result.command === null;
  if (!answeredEvenWhenAborted) firstFailureSinceLastSuccess.delete(client);
}

function normalizeStatementError(client: ClientBase, error: unknown): Error {
  const normalized = normalizePgClientError(client, error);
  if (
    (SqlQueryError.is(normalized) || SqlConnectionError.is(normalized)) &&
    normalized.sqlState !== undefined &&
    normalized.sqlState !== IN_FAILED_SQL_TRANSACTION &&
    !firstFailureSinceLastSuccess.has(client)
  ) {
    firstFailureSinceLastSuccess.set(client, normalized);
  }
  return normalized;
}

function assertClientUsable(client: ClientBase): void {
  if (hasLostConnection(client))
    throw driverError('DRIVER.NOT_CONNECTED', 'Postgres connection is no longer usable.');
}

async function closeClientStreams(client: ClientBase): Promise<void> {
  await Promise.all([...(clientStreams.get(client) ?? [])].map((close) => close()));
}

function acquireClientQueryLock(client: ClientBase): Promise<() => void> {
  let mutex = clientQueryLocks.get(client);
  if (mutex === undefined) {
    mutex = new AsyncMutex();
    clientQueryLocks.set(client, mutex);
  }
  return mutex.lock();
}

abstract class PostgresQueryable<C extends PoolClient | Client = PoolClient | Client>
  implements SqlQueryable
{
  abstract acquireClient(): Promise<C>;
  abstract releaseClient(client: C): Promise<void>;

  protected readonly options: ConnectionOptions;
  readonly queryRows?: (request: SqlExecuteRequest) => Promise<BufferedQueryRows>;

  constructor(options: ConnectionOptions) {
    this.options = options;
    if (options.cursorDisabled) {
      this.queryRows = (request) => this.dispatchQueryRows(request);
    }
  }

  protected async dispatchQueryRows(request: SqlExecuteRequest): Promise<BufferedQueryRows> {
    const preparedStatementHandle = request.preparedStatementHandle;
    if (preparedStatementHandle === undefined || !this.options.preparedStatementsEnabled) {
      return await this.runQueryRows(request);
    }
    const name = this.preparedStatementName(preparedStatementHandle);
    return await this.withStaleHandleRetry(preparedStatementHandle, name, (stmtName) =>
      this.runQueryRows(request, stmtName),
    );
  }

  protected async runQueryRows(
    request: SqlExecuteRequest,
    name?: string,
  ): Promise<BufferedQueryRows> {
    const client = await this.acquireClient();
    try {
      return await this.executeBufferedValues(client, request.sql, request.params, name);
    } catch (error) {
      throw normalizeStatementError(client, error);
    } finally {
      await this.releaseClient(client);
    }
  }

  protected async executeBufferedValues(
    client: PoolClient | Client,
    sql: string,
    params: readonly unknown[] | undefined,
    name?: string,
  ): Promise<BufferedQueryRows> {
    const releaseLock = await acquireClientQueryLock(client);
    try {
      assertClientUsable(client);
      const supportsFast = supportsFastPreparedQuery(client);
      if (name !== undefined && sql.length > 0 && supportsFast) {
        const fastValues = prepareFastBindValues(params);
        if (fastValues !== undefined) {
          const fastResult = await new Promise<FastPreparedQueryResult>((resolve, reject) => {
            client.query(
              new FastPreparedQuery(name, sql, fastValues, (err, res) => {
                if (err !== null && err !== undefined) reject(err);
                else if (res !== undefined) resolve(res);
                else reject(new Error('FastPreparedQuery completed without result'));
              }),
            );
          });
          if (!fastResult.empty) {
            firstFailureSinceLastSuccess.delete(client);
          }
          return { kind: 'values', columns: fastResult.columns, rows: fastResult.rows };
        }
      }

      if (!supportsFast) {
        const result = await client.query({
          name,
          text: sql,
          values: blindCast<
            unknown[],
            'pg query types require a mutable array but pg does not mutate execution params'
          >(params ?? []),
          types: serverTextTypes,
        });
        clearFailureUnlessEmptyStatement(client, result);
        return { kind: 'records', rows: result.rows };
      }

      const result = await client.query({
        name,
        text: sql,
        values: blindCast<
          unknown[],
          'pg query types require a mutable array but pg does not mutate execution params'
        >(params ?? []),
        types: serverTextTypes,
        rowMode: 'array',
      });
      clearFailureUnlessEmptyStatement(client, result);
      if (Array.isArray(result) || result.fields === undefined) {
        return {
          kind: 'records',
          rows: Array.isArray(result) ? (result.at(-1)?.rows ?? []) : result.rows,
        };
      }
      const fields = result.fields;
      const columns = new Array<string>(fields.length);
      for (let i = 0; i < fields.length; i++) {
        columns[i] = fields[i]?.name ?? '';
      }
      return {
        kind: 'values',
        columns,
        rows: blindCast<ReadonlyArray<readonly unknown[]>, 'pg array rowMode returns value arrays'>(
          result.rows,
        ),
      };
    } finally {
      releaseLock();
    }
  }

  // runQuery and runExecute normalize every error from the client, and acquireClient throws only
  // normalized or driver errors, so nothing here normalizes again.
  async *query<Row = Record<string, unknown>>(request: SqlExecuteRequest): AsyncIterable<Row> {
    const preparedStatementHandle = request.preparedStatementHandle;
    if (preparedStatementHandle === undefined || !this.options.preparedStatementsEnabled) {
      yield* this.runQuery<Row>(request);
      return;
    }
    const name = this.preparedStatementName(preparedStatementHandle);
    yield* this.withStaleHandleStreamRetry<Row>(preparedStatementHandle, name, (name) =>
      this.runQuery<Row>(request, name),
    );
  }

  async execute(request: SqlExecuteRequest): Promise<SqlStatementStats> {
    const preparedStatementHandle = request.preparedStatementHandle;
    if (preparedStatementHandle === undefined || !this.options.preparedStatementsEnabled) {
      return await this.runExecute(request);
    }
    const name = this.preparedStatementName(preparedStatementHandle);
    return await this.withStaleHandleRetry(preparedStatementHandle, name, (name) =>
      this.runExecute(request, name),
    );
  }

  private preparedStatementName(handle: PreparedStatementHandle): string {
    const existingName = handle.get();
    if (typeof existingName === 'string') {
      return existingName;
    }
    const mintedName = this.options.handleAllocator.mint();
    handle.set(mintedName);
    return mintedName;
  }

  private async withStaleHandleRetry<Result>(
    preparedStatementHandle: PreparedStatementHandle,
    name: string,
    attempt: (name: string) => Promise<Result>,
  ): Promise<Result> {
    try {
      return await attempt(name);
    } catch (error) {
      if (!isStalePreparedStatementError(error)) {
        throw error;
      }
      // pg's parsedStatements still records the old name; only a fresh name
      // forces pg to re-Parse on this Client.
      const retryName = this.options.handleAllocator.mint();
      preparedStatementHandle.set(retryName);
      try {
        return await attempt(retryName);
      } catch (retryError) {
        throw prepareFailedError(retryError, retryName);
      }
    }
  }

  private async *withStaleHandleStreamRetry<Row>(
    preparedStatementHandle: PreparedStatementHandle,
    name: string,
    attempt: (name: string) => AsyncIterable<Row>,
  ): AsyncIterable<Row> {
    const stream = await this.withStaleHandleRetry(preparedStatementHandle, name, async (name) => {
      const iterator = attempt(name)[Symbol.asyncIterator]();
      return { iterator, first: await iterator.next() };
    });

    if (stream.first.done) {
      return;
    }

    let streamCompleted = false;
    try {
      yield stream.first.value;
      while (true) {
        const next = await stream.iterator.next();
        if (next.done) {
          streamCompleted = true;
          return;
        }
        yield next.value;
      }
    } finally {
      if (!streamCompleted) {
        await stream.iterator.return?.();
      }
    }
  }

  private async runExecute(request: SqlExecuteRequest, name?: string): Promise<SqlStatementStats> {
    const client = await this.acquireClient();
    try {
      const releaseLock = await acquireClientQueryLock(client);
      try {
        assertClientUsable(client);
        const result = await client.query({
          name,
          text: request.sql,
          values: blindCast<
            unknown[],
            'pg query types require a mutable array but pg does not mutate execution params'
          >(request.params ?? []),
        });
        clearFailureUnlessEmptyStatement(client, result);
        return { affectedRows: result.rowCount ?? 0 };
      } finally {
        releaseLock();
      }
    } catch (error) {
      throw normalizeStatementError(client, error);
    } finally {
      await this.releaseClient(client);
    }
  }

  // Whether this queryable already runs inside an explicit transaction, so
  // cursor streaming can skip its own BEGIN/COMMIT wrap. Defaults to false:
  // a plain execute (pool or direct driver) is autocommit and needs the wrap.
  // Only PostgresTransactionImpl (always true) and PostgresConnectionImpl
  // (tracks an open beginTransaction) diverge.
  protected inExplicitTransaction(): boolean {
    return false;
  }

  private async *runQuery<Row>(request: SqlExecuteRequest, name?: string): AsyncIterable<Row> {
    const client = await this.acquireClient();
    let rows: ReadonlyArray<Record<string, unknown>>;
    try {
      if (!this.options.cursorDisabled) {
        // A cursor occupies the connection for the stream's whole lifetime,
        // so the lock spans it (BEGIN…COMMIT included); released in `finally`
        // on completion, stream error, and consumer abandonment — and before
        // the buffered fallback below, which takes its own per-statement lock.
        const releaseLock = await acquireClientQueryLock(client);
        const stream = this.streamWithPortalProtection(
          client,
          request,
          this.options.cursorBatchSize,
          name,
        )[Symbol.asyncIterator]();
        let onEnd = () => {};
        const ended = new Promise<void>((resolve) => {
          onEnd = resolve;
        });
        client.on('end', onEnd);
        let streams = clientStreams.get(client);
        if (streams === undefined) {
          streams = new Set();
          clientStreams.set(client, streams);
        }
        const registered = streams;
        let closing: Promise<void> | undefined;
        const close = () =>
          (closing ??= (async () => {
            try {
              await Promise.race([stream.return?.(), ended]);
            } finally {
              registered.delete(close);
              client.removeListener?.('end', onEnd);
              releaseLock();
            }
          })());
        registered.add(close);
        try {
          assertClientUsable(client);
          while (true) {
            assertClientUsable(client);
            const next = await stream.next();
            assertClientUsable(client);
            if (next.done) break;
            yield blindCast<Row, 'postgres cursor rows are dynamically shaped'>(next.value);
          }
          firstFailureSinceLastSuccess.delete(client);
          return;
        } catch (cursorError) {
          // Non-pg cursor-specific errors fall through to the buffered path;
          // real pg errors and errors from a lost connection propagate.
          if (
            hasLostConnection(client) ||
            !(cursorError instanceof Error) ||
            isPostgresError(cursorError)
          ) {
            throw cursorError;
          }
        } finally {
          await close();
        }
      }

      rows = await this.executeBuffered(client, request.sql, request.params, name);
    } catch (error) {
      throw normalizeStatementError(client, error);
    } finally {
      await this.releaseClient(client);
    }
    for (const row of rows) {
      yield blindCast<Row, 'postgres query rows are dynamically shaped'>(row);
    }
  }

  async explain(request: SqlExecuteRequest): Promise<SqlExplainResult> {
    // SQL is generated by Prisma 8 planners (or validated raw paths), so
    // EXPLAIN prefixing preserves the same statement semantics.
    const text = `EXPLAIN (FORMAT JSON) ${request.sql}`;
    const client = await this.acquireClient();
    try {
      const releaseLock = await acquireClientQueryLock(client);
      try {
        assertClientUsable(client);
        const result = await client
          .query(text, request.params === undefined ? undefined : [...request.params])
          .catch(rethrowStatementError(client));
        firstFailureSinceLastSuccess.delete(client);
        return {
          rows: blindCast<ReadonlyArray<Record<string, unknown>>, 'pg does not type query rows'>(
            result.rows,
          ),
        };
      } finally {
        releaseLock();
      }
    } finally {
      await this.releaseClient(client);
    }
  }

  // A suspended cursor portal lives in the session's implicit transaction,
  // which ends at the next Sync processed on that backend session. On a
  // single-session multiplexer (a PGlite-backed `prisma dev` server, a
  // transaction-mode pooler) traffic from other logical clients — or the
  // server's own bookkeeping queries — can inject that Sync between two
  // batch reads, destroying the portal mid-stream (`portal "C_N" does not
  // exist`). An explicit transaction is the only portal lifetime the
  // protocol guarantees, so wrap streamed execution in one unless the
  // queryable is already inside a transaction.
  private async *streamWithPortalProtection(
    client: ClientBase,
    request: SqlExecuteRequest,
    cursorBatchSize: number,
    name?: string,
  ): AsyncIterable<Record<string, unknown>> {
    if (this.inExplicitTransaction()) {
      yield* this.executeWithCursor(client, request.sql, request.params, cursorBatchSize, name);
      return;
    }

    // The caller (runQuery) already holds the per-client query lock for the
    // whole stream span, so the BEGIN…COMMIT wrap cannot interleave with any
    // other query on this client.
    await client.query('BEGIN');
    let streamFailed = false;
    try {
      yield* this.executeWithCursor(client, request.sql, request.params, cursorBatchSize, name);
    } catch (error) {
      streamFailed = true;
      throw error;
    } finally {
      // Terminating COMMIT runs on every exit — normal completion, stream
      // error, and consumer abandonment (early `.return()`), the last of
      // which leaves the generator right after this `finally`, so the COMMIT
      // and its error handling must live inside it. `commitStreamSpan`
      // surfaces a failing COMMIT unless the stream itself already threw
      // (then that error wins).
      await this.commitStreamSpan(client, streamFailed);
    }
  }

  // COMMIT also terminates an aborted transaction (Postgres downgrades it to
  // ROLLBACK), so this one terminator covers success, error, and abandonment.
  // The throw lives here rather than lexically in the caller's `finally` both
  // to keep that failure on every exit path and to avoid a `throw` inside a
  // `finally` block.
  private async commitStreamSpan(client: ClientBase, streamFailed: boolean): Promise<void> {
    try {
      await client.query('COMMIT');
    } catch (commitError) {
      if (!streamFailed) {
        throw commitError;
      }
    }
  }

  private async *executeWithCursor(
    client: ClientBase,
    sql: string,
    params: readonly unknown[] | undefined,
    cursorBatchSize: number,
    name?: string,
  ): AsyncIterable<Record<string, unknown>> {
    const values = blindCast<
      unknown[],
      'pg cursor types require a mutable array but pg does not mutate execution params'
    >(params ?? []);
    const config = { types: serverTextTypes };
    const cursor = client.query(
      name === undefined
        ? new Cursor(sql, values, config)
        : new NamedCursor({ name, text: sql, values, config }),
    );

    try {
      while (true) {
        const rows = await readCursor(cursor, cursorBatchSize);
        if (rows.length === 0) {
          break;
        }

        for (const row of rows) {
          yield row;
        }
      }
    } finally {
      await closeCursor(cursor);
    }
  }

  // Return buffered rows separately so runQuery can release both the query
  // lock and its owned pool lease before handing control to the consumer.
  private async executeBuffered(
    client: PoolClient | Client,
    sql: string,
    params: readonly unknown[] | undefined,
    name?: string,
  ): Promise<ReadonlyArray<Record<string, unknown>>> {
    const config: QueryConfig = {
      name,
      text: sql,
      values: blindCast<
        unknown[],
        'pg query types require a mutable array but pg does not mutate execution params'
      >(params ?? []),
      types: serverTextTypes,
    };
    const releaseLock = await acquireClientQueryLock(client);
    let result: PgQueryResult;
    try {
      assertClientUsable(client);
      result = await client.query(config);
      clearFailureUnlessEmptyStatement(client, result);
    } finally {
      releaseLock();
    }
    return blindCast<ReadonlyArray<Record<string, unknown>>, 'pg does not type query rows'>(
      result.rows,
    );
  }
}

/**
 * Transaction-open flag shared between a connection and the driver whose
 * socket it borrows. A direct driver runs every query — connection-scoped or
 * driver-level — on one client, so a driver-level query issued while the
 * connection holds an open transaction must see that state: the cursor
 * portal-protection wrap would otherwise issue its own BEGIN…COMMIT and
 * terminate the caller's transaction mid-flight.
 */
interface SharedTransactionState {
  open: boolean;
  /** A BEGIN the driver sent has not been ended by a COMMIT or ROLLBACK that succeeded. */
  unfinishedOnServer: boolean;
}

class PostgresConnectionImpl extends PostgresQueryable implements SqlConnection {
  #connection: PoolClient | Client;
  #onRelease: (() => void) | undefined;
  #onDestroy: ((reason: unknown) => Promise<void> | void) | undefined;
  #txState: SharedTransactionState;

  constructor(
    connection: PoolClient | Client,
    options: ConnectionOptions,
    onRelease?: () => void,
    onDestroy?: (reason: unknown) => Promise<void> | void,
    txState?: SharedTransactionState,
  ) {
    super(options);
    this.#connection = connection;
    this.#onRelease = onRelease;
    this.#onDestroy = onDestroy;
    this.#txState = txState ?? { open: false, unfinishedOnServer: false };
  }

  override acquireClient(): Promise<PoolClient | Client> {
    return Promise.resolve(this.#connection);
  }

  override releaseClient(_client: PoolClient | Client): Promise<void> {
    return Promise.resolve();
  }

  protected override inExplicitTransaction(): boolean {
    return this.#txState.open;
  }

  async beginTransaction(start?: SqlTransactionOptions): Promise<SqlTransaction> {
    const statements = {
      ReadUncommitted: 'BEGIN ISOLATION LEVEL READ UNCOMMITTED',
      ReadCommitted: 'BEGIN ISOLATION LEVEL READ COMMITTED',
      RepeatableRead: 'BEGIN ISOLATION LEVEL REPEATABLE READ',
      Serializable: 'BEGIN ISOLATION LEVEL SERIALIZABLE',
    };
    const sql =
      start?.isolationLevel !== undefined
        ? statements[validatePostgresIsolationLevel(start.isolationLevel)]
        : 'BEGIN';
    const releaseLock = await acquireClientQueryLock(this.#connection);
    try {
      assertClientUsable(this.#connection);
      await this.#connection.query(sql).catch(rethrowClientError(this.#connection));
      firstFailureSinceLastSuccess.delete(this.#connection);
    } finally {
      releaseLock();
    }
    this.#txState.open = true;
    this.#txState.unfinishedOnServer = true;
    return new PostgresTransactionImpl(
      this.#connection,
      this.options,
      () => {
        this.#txState.open = false;
      },
      () => {
        this.#txState.unfinishedOnServer = false;
      },
    );
  }

  async release(): Promise<void> {
    const conn = this.#connection;
    if ('release' in conn) {
      conn.release();
    }
    const onRelease = this.#onRelease;
    this.#onRelease = undefined;
    this.#onDestroy = undefined;
    onRelease?.();
  }

  async destroy(reason?: unknown): Promise<void> {
    const onDestroy = this.#onDestroy;
    const onRelease = this.#onRelease;
    this.#onDestroy = undefined;
    this.#onRelease = undefined;

    const conn = this.#connection;
    markClientAbandoned(conn);
    void closeClientStreams(conn).catch(() => undefined);
    if ('release' in conn) {
      // Pass a truthy Error to pg's PoolClient.release so the pool evicts the
      // client instead of returning it for reuse. A connection that reaches
      // destroy() is in an indeterminate state (failed rollback/commit, etc.)
      // and must not be handed back to another caller. The Error value is
      // surfaced on pg-pool's 'release' event as advisory context; pg-pool
      // itself only uses its truthiness for the eviction decision.
      const releaseArg: Error =
        reason instanceof Error ? reason : new Error('Connection destroyed');
      conn.release(releaseArg);
    }

    if (onDestroy) {
      await onDestroy(reason);
    } else {
      onRelease?.();
    }
  }
}

class PostgresTransactionImpl extends PostgresQueryable implements SqlTransaction {
  #connection: PoolClient | Client;
  #onSettled: (() => void) | undefined;
  readonly #onEnded: () => void;

  constructor(
    connection: PoolClient | Client,
    options: ConnectionOptions,
    onSettled: () => void,
    onEnded: () => void,
  ) {
    super(options);
    this.#connection = connection;
    this.#onSettled = onSettled;
    this.#onEnded = onEnded;
  }

  override acquireClient(): Promise<PoolClient | Client> {
    return Promise.resolve(this.#connection);
  }

  override releaseClient(_client: PoolClient | Client): Promise<void> {
    return Promise.resolve();
  }

  protected override inExplicitTransaction(): boolean {
    return true;
  }

  #settle(): void {
    const onSettled = this.#onSettled;
    this.#onSettled = undefined;
    onSettled?.();
  }

  // Settle in `finally` so the parent connection's transaction flag clears
  // even when COMMIT/ROLLBACK fails. Otherwise a reused connection would still
  // report inExplicitTransaction() === true and skip the BEGIN/COMMIT wrap,
  // silently reopening the portal race on a connection whose transaction state
  // no longer matches reality.
  async commit(): Promise<void> {
    const releaseLock = await acquireClientQueryLock(this.#connection);
    try {
      assertClientUsable(this.#connection);
      const result = await this.#connection
        .query('COMMIT')
        .catch(rethrowClientError(this.#connection));
      this.#onEnded();
      if (result.command === 'ROLLBACK') {
        throw transactionRolledBackError(firstFailureSinceLastSuccess.get(this.#connection));
      }
    } finally {
      releaseLock();
      this.#settle();
    }
  }

  async rollback(): Promise<void> {
    const releaseLock = await acquireClientQueryLock(this.#connection);
    try {
      assertClientUsable(this.#connection);
      await this.#connection.query('ROLLBACK').catch(rethrowClientError(this.#connection));
      this.#onEnded();
    } finally {
      releaseLock();
      this.#settle();
    }
  }

  async savepoint(name: string): Promise<SqlTransaction> {
    return openPostgresSavepoint(this.#connection, this.options, name);
  }
}

class PostgresSavepointImpl extends PostgresQueryable implements SqlTransaction {
  readonly #connection: PoolClient | Client;
  readonly #name: string;

  constructor(connection: PoolClient | Client, options: ConnectionOptions, name: string) {
    super(options);
    this.#connection = connection;
    this.#name = name;
  }

  override acquireClient(): Promise<PoolClient | Client> {
    return Promise.resolve(this.#connection);
  }

  override releaseClient(_client: PoolClient | Client): Promise<void> {
    return Promise.resolve();
  }

  protected override inExplicitTransaction(): boolean {
    return true;
  }

  async commit(): Promise<void> {
    await sendSavepointStatement(this.#connection, `RELEASE SAVEPOINT ${this.#name}`);
  }

  async rollback(): Promise<void> {
    await sendSavepointStatement(this.#connection, `ROLLBACK TO SAVEPOINT ${this.#name}`);
  }

  async savepoint(name: string): Promise<SqlTransaction> {
    return openPostgresSavepoint(this.#connection, this.options, name);
  }
}

async function sendSavepointStatement(connection: PoolClient | Client, sql: string): Promise<void> {
  const releaseLock = await acquireClientQueryLock(connection);
  try {
    assertClientUsable(connection);
    await connection.query(sql).catch(rethrowStatementError(connection));
    firstFailureSinceLastSuccess.delete(connection);
  } finally {
    releaseLock();
  }
}

async function openPostgresSavepoint(
  connection: PoolClient | Client,
  options: ConnectionOptions,
  name: string,
): Promise<PostgresSavepointImpl> {
  await sendSavepointStatement(connection, `SAVEPOINT ${name}`);
  return new PostgresSavepointImpl(connection, options, name);
}

class PostgresPoolDriverImpl
  extends PostgresQueryable<PoolClient>
  implements SqlDriver<PostgresBinding>
{
  private readonly pool: PoolType;
  readonly #sessionSettings: SessionSettingsGuard;
  readonly #lastUse: PoolLastUse;
  readonly #ownedByDriver: boolean;
  #closed = false;

  constructor(
    options: PostgresDriverOptions & {
      connect: { readonly pool: PoolType; readonly ownedByDriver: boolean };
    },
  ) {
    super(buildConnectionOptions(options));
    this.pool = options.connect.pool;
    this.#lastUse = poolLastUse(this.pool);
    this.#sessionSettings = new SessionSettingsGuard(options.sessionSettings ?? {}, this.pool);
    this.#ownedByDriver = options.connect.ownedByDriver;
  }

  get state(): SqlDriverState {
    return this.#closed ? 'closed' : 'connected';
  }

  // Bound drivers are created via createBoundDriverFromBinding with pool already
  // configured; connect is intentionally no-op.
  async connect(_binding: PostgresBinding): Promise<void> {}

  async acquireConnection(): Promise<SqlConnection> {
    const client = await this.acquireClient();
    return new PostgresConnectionImpl(client, this.options, () =>
      this.#sessionSettings.forget(client),
    );
  }

  async close(): Promise<void> {
    if (this.#closed) {
      return;
    }
    this.#closed = true;
    if (this.#ownedByDriver) {
      await this.pool.end();
    }
  }

  /**
   * Takes a client from the pool that is alive. A client that sat idle is checked first, and a dead
   * one is evicted for another; the caller's statement is never sent on a client found dead.
   */
  async acquireClient(): Promise<PoolClient> {
    return this.#acquireLiveClient();
  }

  async #acquireLiveClient(first?: {
    readonly client: PoolClient;
    readonly verdict: ReturnType<PoolLastUse['verdict']>;
  }): Promise<PoolClient> {
    let lastCheckFailure: SqlConnectionError | undefined;
    for (let pass = 1; ; pass++) {
      const client = pass === 1 && first !== undefined ? first.client : await this.#checkOut();
      const verdict =
        pass === 1 && first !== undefined ? first.verdict : this.#lastUse.verdict(client);
      if (verdict === 'use') {
        await this.#ensureSessionSettings(client);
        return client;
      }
      if (verdict === 'check') {
        const failure = await this.#checkLiveness(client);
        if (failure === undefined) return client;
        lastCheckFailure = failure;
        evictClient(client, failedCheckEviction(failure));
      } else {
        evictClient(client, olderClientEviction());
      }
      if (pass > poolMax(this.pool)) throw lastCheckFailure ?? noLiveClientFound(pass);
    }
  }

  async #checkOut(): Promise<PoolClient> {
    // pg-pool detaches its own 'error' forwarding while a client is checked
    // out, so a connection error during a liveness check, held connection,
    // transaction, or cursor emits on the client itself; without a listener
    // that kills the process.
    let pooled: PoolClient;
    try {
      pooled = await this.pool.connect();
    } catch (error) {
      throw normalizePgConnectFailure(error);
    }
    return watchClientLoss(suppressIdleConnectionErrors(pooled));
  }

  async #ensureSessionSettings(client: PoolClient): Promise<void> {
    try {
      await ensureSessionSettings(this.#sessionSettings, client);
    } catch (error) {
      const normalized = normalizePgClientError(client, error);
      client.release(true);
      throw normalized;
    }
  }

  /**
   * Sends one statement with the liveness check's time limit: the session settings when they are
   * due, else an empty statement. Returns why the client is dead, or undefined when the server
   * answered, which an error other than a connection error also proves.
   */
  async #checkLiveness(client: PoolClient): Promise<SqlConnectionError | undefined> {
    const startedAt = this.#lastUse.now();
    const settingsDue = this.#sessionSettings.needs(client);
    try {
      await sendLivenessCheck(this.#sessionSettings, client, settingsDue);
      return undefined;
    } catch (error) {
      const normalized = normalizePgClientError(client, error);
      if (SqlQueryError.is(normalized)) {
        if (!settingsDue) return undefined;
        client.release(true);
        throw normalized;
      }
      this.#lastUse.recordFailedCheck(startedAt);
      return SqlConnectionError.is(normalized)
        ? normalized
        : new SqlConnectionError(
            `A pooled Postgres connection gave no answer from the server to its liveness check (time limit ${livenessCheckLimits.timeoutMillis} ms): ${normalized.message}`,
            { cause: normalized, transient: true },
          );
    }
  }

  protected override runQueryRows(
    request: SqlExecuteRequest,
    name?: string,
  ): Promise<BufferedQueryRows> {
    if (
      name !== undefined &&
      request.sql.length > 0 &&
      this.pool instanceof Pool &&
      this.pool.connect === Pool.prototype.connect
    ) {
      const fastValues = prepareFastBindValues(request.params);
      if (fastValues !== undefined) {
        return new Promise<BufferedQueryRows>((resolve, reject) => {
          this.pool.connect((connectErr, rawClient, release) => {
            if (connectErr !== undefined && connectErr !== null) {
              reject(normalizePgConnectFailure(connectErr));
              return;
            }
            if (rawClient === undefined) {
              reject(normalizePgConnectFailure(new Error('pg pool returned no client')));
              return;
            }
            const client = watchClientLoss(suppressIdleConnectionErrors(rawClient));
            const verdict = this.#lastUse.verdict(client);
            if (
              verdict === 'use' &&
              !this.#sessionSettings.needs(client) &&
              supportsFastPreparedQuery(client)
            ) {
              let released = false;
              const releaseOnce = (): void => {
                if (!released) {
                  released = true;
                  release();
                }
              };
              try {
                assertClientUsable(client);
                client.query(
                  new FastPreparedQuery(name, request.sql, fastValues, (queryErr, res) => {
                    if (queryErr !== null && queryErr !== undefined) {
                      const normalized = normalizeStatementError(client, queryErr);
                      releaseOnce();
                      reject(normalized);
                      return;
                    }
                    if (res === undefined) {
                      releaseOnce();
                      reject(new Error('FastPreparedQuery completed without result'));
                      return;
                    }
                    if (!res.empty) {
                      firstFailureSinceLastSuccess.delete(client);
                    }
                    releaseOnce();
                    resolve({ kind: 'values', columns: res.columns, rows: res.rows });
                  }),
                );
              } catch (submitErr) {
                const normalized = normalizeStatementError(client, submitErr);
                releaseOnce();
                reject(normalized);
              }
              return;
            }

            // Cold/idle/needs-session-settings fallback: finish acquisition through the shared liveness loop
            this.#finishAcquiredQueryRows(client, verdict, request, name).then(resolve, reject);
          });
        });
      }
    }
    return super.runQueryRows(request, name);
  }

  async #finishAcquiredQueryRows(
    firstClient: PoolClient,
    firstVerdict: ReturnType<PoolLastUse['verdict']>,
    request: SqlExecuteRequest,
    name: string | undefined,
  ): Promise<BufferedQueryRows> {
    const client = await this.#acquireLiveClient({ client: firstClient, verdict: firstVerdict });
    try {
      return await this.executeBufferedValues(client, request.sql, request.params, name);
    } catch (error) {
      throw normalizeStatementError(client, error);
    } finally {
      await this.releaseClient(client);
    }
  }

  async releaseClient(client: PoolClient): Promise<void> {
    client.release();
  }
}

class PostgresDirectDriverImpl
  extends PostgresQueryable<Client>
  implements SqlDriver<PostgresBinding>
{
  private readonly directClient: Client;
  readonly #sessionSettings: SessionSettingsGuard;
  readonly #ownedByDriver: boolean;
  readonly #connectionMutex = new AsyncMutex();
  #closed = false;
  #connected = false;
  #connectPromise: Promise<void> | undefined;
  #connectFailure: Error | undefined;
  // Shared with every connection this driver hands out: one socket means a
  // driver-level query must know when a connection's transaction is open, or
  // the cursor portal-protection wrap would COMMIT the caller's transaction.
  readonly #txState: SharedTransactionState = { open: false, unfinishedOnServer: false };

  constructor(
    options: PostgresDriverOptions & {
      connect: { readonly client: Client; readonly ownedByDriver: boolean };
    },
  ) {
    super(buildConnectionOptions(options));
    this.directClient = watchClientLoss(options.connect.client);
    this.#ownedByDriver = options.connect.ownedByDriver;
    this.#sessionSettings = new SessionSettingsGuard(
      options.sessionSettings ?? {},
      this.directClient,
    );
  }

  protected override inExplicitTransaction(): boolean {
    return this.#txState.open;
  }

  get state(): SqlDriverState {
    return this.#closed || hasLostConnection(this.directClient) ? 'closed' : 'connected';
  }

  // Bound drivers are created via createBoundDriverFromBinding with client already
  // configured; connect is intentionally no-op.
  async connect(_binding: PostgresBinding): Promise<void> {}

  async acquireConnection(): Promise<SqlConnection> {
    const releaseLease = await this.#connectionMutex.lock();
    try {
      const client = await this.acquireClient();
      return new PostgresConnectionImpl(
        client,
        this.options,
        () => {
          this.#sessionSettings.forget(client);
          releaseLease();
        },
        // A direct driver has a single underlying socket, so a destroyed
        // connection means the driver itself is no longer usable. Tear down
        // the driver while still holding the lease so that any
        // acquireConnection() queued on #connectionMutex only observes the
        // driver after .end() has completed and #closed is set — preventing
        // a concurrent caller from reusing a socket that is already being
        // closed. The lease is released in a finally so a failing .end()
        // cannot leave the mutex permanently held.
        async () => {
          try {
            await this.#closeWhileHoldingLease({ waitForStatement: false });
          } finally {
            releaseLease();
          }
        },
        this.#txState,
      );
    } catch (error) {
      releaseLease();
      throw error;
    }
  }

  async close(): Promise<void> {
    const releaseLease = await this.#connectionMutex.lock();
    try {
      await this.#closeWhileHoldingLease({ waitForStatement: true });
    } finally {
      releaseLease();
    }
  }

  // close() waits for the statement or cursor stream in flight to finish; destroy() is for a connection in an indeterminate state, so it ends the socket at once.
  async #closeWhileHoldingLease(options: { readonly waitForStatement: boolean }): Promise<void> {
    if (this.#closed) {
      return;
    }
    this.#closed = true;
    if (!this.#ownedByDriver) {
      if (!options.waitForStatement) await this.#giveUpSuppliedClient();
      return;
    }
    if (this.#connectFailure !== undefined) {
      // Under pg-cloudflare, end() on a client whose connect failed never settles.
      void this.directClient.end().catch(() => undefined);
      return;
    }
    const releaseQueryLock = options.waitForStatement
      ? await acquireClientQueryLock(this.directClient)
      : () => {};
    try {
      await this.directClient.end();
    } finally {
      releaseQueryLock();
    }
    this.#connected = false;
  }

  async #giveUpSuppliedClient(): Promise<void> {
    markClientAbandoned(this.directClient);
    await closeClientStreams(this.directClient).catch(() => undefined);
    if (this.#txState.unfinishedOnServer)
      await this.#rollbackUnderQueryLock().catch(() => undefined);
  }

  async #rollbackUnderQueryLock(): Promise<void> {
    const releaseLock = await acquireClientQueryLock(this.directClient);
    try {
      await this.directClient.query('ROLLBACK');
    } finally {
      releaseLock();
    }
  }

  // A pg.Client cannot be reused after its connection dies or a connect fails, so the driver
  // rejects instead of handing out the dead client.
  async acquireClient(): Promise<Client> {
    if (this.#connectFailure !== undefined) {
      throw this.#connectFailure;
    }
    if (this.#closed || hasLostConnection(this.directClient)) {
      throw driverError(
        'DRIVER.NOT_CONNECTED',
        'Postgres connection lost or closed. Create a new client to reconnect.',
      );
    }
    if (!this.#connected) await this.#connectDirectClient();
    await ensureSessionSettings(this.#sessionSettings, this.directClient).catch(
      rethrowClientError(this.directClient),
    );
    return this.directClient;
  }

  async #connectDirectClient(): Promise<void> {
    if (this.#connectPromise === undefined) {
      if (hasStartedConnecting(this.directClient)) {
        this.#connected = true;
        return;
      }
      this.#connectPromise = this.#connectClient();
    }
    await this.#connectPromise;
  }

  async #connectClient(): Promise<void> {
    try {
      await this.directClient.connect();
    } catch (error: unknown) {
      this.#connectFailure = normalizePgConnectFailure(error);
      this.#connectPromise = undefined;
      throw this.#connectFailure;
    }
    this.#connected = true;
  }

  async releaseClient(_client: Client): Promise<void> {}
}

export function createBoundDriverFromBinding(
  binding: PostgresBinding,
  cursorOpts: PostgresDriverCreateOptions['cursor'],
  extraOpts?: Pick<PostgresDriverCreateOptions, 'preparedStatements' | 'sessionSettings'>,
): SqlDriver<PostgresBinding> {
  const preparedStatements = extraOpts?.preparedStatements;
  const sessionSettings = extraOpts?.sessionSettings;
  switch (binding.kind) {
    case 'url': {
      const pool = suppressIdleConnectionErrors(
        createPgPool(
          {
            connectionString: binding.url,
            connectionTimeoutMillis: 20_000,
            idleTimeoutMillis: 30_000,
          },
          sessionSettings ?? {},
        ),
      );
      return new PostgresPoolDriverImpl({
        connect: { pool, ownedByDriver: true },
        cursor: cursorOpts,
        preparedStatements,
        sessionSettings,
      });
    }
    case 'pgPool':
      return new PostgresPoolDriverImpl({
        connect: {
          pool: suppressIdleConnectionErrors(binding.pool),
          ownedByDriver: binding.ownedByDriver,
        },
        cursor: cursorOpts,
        preparedStatements,
        sessionSettings,
      });
    case 'pgClient':
      if (hasLostConnection(binding.client)) {
        throw driverError(
          'DRIVER.NOT_CONNECTED',
          'This pg client lost its connection or was given up by an earlier driver. Create a new client to reconnect.',
        );
      }
      return new PostgresDirectDriverImpl({
        connect: {
          client: suppressIdleConnectionErrors(binding.client),
          ownedByDriver: binding.ownedByDriver,
        },
        cursor: cursorOpts,
        preparedStatements,
        sessionSettings,
      });
  }
}

async function sendLivenessCheck(
  guard: SessionSettingsGuard,
  client: ClientBase,
  settingsDue: boolean,
): Promise<void> {
  const timeLimitMillis = livenessCheckLimits.timeoutMillis;
  const releaseLock = await acquireClientQueryLock(client);
  try {
    if (settingsDue) await guard.ensure(client, timeLimitMillis);
    else await client.query(timedStatement({ text: '' }, timeLimitMillis));
  } finally {
    releaseLock();
  }
}

const PG_POOL_DEFAULT_MAX = 10;

/** The pool's `max`, or pg-pool's default for a pool-like object that has none. */
function poolMax(pool: object): number {
  const options = 'options' in pool ? pool.options : undefined;
  const max =
    typeof options === 'object' && options !== null && 'max' in options ? options.max : undefined;
  return typeof max === 'number' && max > 0 ? max : PG_POOL_DEFAULT_MAX;
}

/** Removes a client from its pool, destroying its socket first so a silent peer cannot hold it open. */
function evictClient(client: PoolClient, reason: SqlConnectionError): void {
  destroySocket(client);
  client.release(reason);
}

function failedCheckEviction(failure: SqlConnectionError): SqlConnectionError {
  return new SqlConnectionError(
    'The Postgres driver evicted an idle pooled connection that failed its liveness check.',
    { cause: failure },
  );
}

function noLiveClientFound(taken: number): SqlConnectionError {
  return new SqlConnectionError(
    `The Postgres driver took ${taken} connections from the pool and evicted each one, because each was last used before a liveness check on another connection from the same pool failed. No statement was sent.`,
    { transient: true },
  );
}

function olderClientEviction(): SqlConnectionError {
  return new SqlConnectionError(
    'The Postgres driver evicted an idle pooled connection last used before another connection from the same pool failed its liveness check.',
  );
}

/** Ensures the session settings on a client the driver is about to use, holding the client's query lock while it does. */
async function ensureSessionSettings(
  guard: SessionSettingsGuard,
  client: ClientBase,
): Promise<void> {
  if (!guard.needs(client)) return;
  const releaseLock = await acquireClientQueryLock(client);
  try {
    await guard.ensure(client);
  } finally {
    releaseLock();
  }
}

function readCursor<Row>(cursor: Cursor<Row>, size: number): Promise<Row[]> {
  return callbackToPromise<Row[]>((cb) => {
    cursor.read(size, (err, rows) => cb(err, rows));
  });
}

function closeCursor(cursor: Cursor<unknown>): Promise<void> {
  return callbackToPromise((cb) => cursor.close(cb));
}

function rethrowClientError(client: PoolClient | Client): (error: unknown) => never {
  return (error) => {
    throw normalizePgClientError(client, error);
  };
}

function rethrowStatementError(client: PoolClient | Client): (error: unknown) => never {
  return (error) => {
    throw normalizeStatementError(client, error);
  };
}

function transactionRolledBackError(cause: StatementFailure | undefined): DriverRuntimeError {
  const fix =
    'Let the error of the failed statement reject the transaction, or run a statement that may fail in a nested transaction (a savepoint), for example with tx.transaction(), and catch its error outside it.';
  return Object.assign(
    driverError(
      'DRIVER.TRANSACTION_ROLLED_BACK',
      `PostgreSQL rolled back the transaction instead of committing it, because an earlier statement in it failed. Nothing the transaction wrote was saved. ${fix}`,
    ),
    { fix, ...ifDefined('cause', cause) },
  );
}

// ADR 210 § Stale-handle retry: a re-prepare that fails again surfaces a
// stable code, carrying the driver error as `cause`. ADR 239 governs the
// namespace — `DRIVER` covers driver transport and error normalization.
function prepareFailedError(retryError: unknown, handle: string): DriverRuntimeError {
  const cause = retryError instanceof Error ? retryError : new Error(String(retryError));
  return Object.assign(
    driverError(
      'DRIVER.PREPARE_FAILED',
      `Prepared statement failed again after re-preparing with a fresh handle: ${cause.message}`,
      { handle },
    ),
    { cause },
  );
}
