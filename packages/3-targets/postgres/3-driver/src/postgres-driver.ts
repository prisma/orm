import type { SessionSettings } from '@internal/framework-components/components';
import { SqlConnectionError, SqlQueryError } from '@internal/sql-errors';
import type {
  PreparedStatementHandle,
  SqlConnection,
  SqlDriver,
  SqlDriverState,
  SqlExecuteRequest,
  SqlExplainResult,
  SqlQueryable,
  SqlQueryResult,
  SqlStatementStats,
  SqlTransaction,
  SqlTransactionOptions,
} from '@internal/sql-relational-core/ast';
import { validatePostgresIsolationLevel } from '@internal/target-postgres/transaction-isolation';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { suppressIdleConnectionErrors } from '@internal/utils/suppress-idle-connection-errors';
import type {
  Client,
  ClientBase,
  QueryResult as PgQueryResult,
  PoolClient,
  Pool as PoolType,
  QueryConfig,
  QueryResultRow,
} from 'pg';
import Cursor from 'pg-cursor';
import { callbackToPromise } from './callback-to-promise';
import {
  CHECK_WHAT_THE_STATEMENT_STORED,
  CREATE_A_NEW_CLIENT,
  type DriverRuntimeError,
  describeQueryTimeout,
  driverError,
  notConnectedError,
} from './driver-error';
import { closeHalfReadQueries, HalfReadQuery, isTransactionClosedError } from './half-read-queries';
import { livenessCheckLimits, type PoolLastUse, poolLastUse } from './liveness-check';
import { NamedCursor } from './named-cursor';
import {
  isPostgresError,
  normalizePgClientError,
  normalizePgConnectFailure,
} from './normalize-error';
import {
  destroySocket,
  hasEndedOrBroken,
  hasLostConnection,
  hasQueryOfPg,
  hasStartedConnecting,
  markClientAbandoned,
  onConnectionLoss,
  readsBinary,
  watchClientLoss,
} from './pg-client-state';
import { dropRows, takeRows } from './pg-result-rows';
import {
  assertClientUsable,
  canBeReleased,
  canHoldBegin,
  clientUnusableError,
  dropHeldBegin,
  type HeldBegin,
  holdBegin,
  isMarkedUnusable,
  isUnexpectedAnswersError,
  rollBackWithoutWaiting,
  sendBegin,
  sendCommitOrRollback,
  sendCursor,
  sendSeparatelyFromBegin,
  sendStatement,
} from './send-statement';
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
 * stream iteration deadlocks, exactly as under pg@8's queue. The end of a
 * transaction closes the streams in it and does not wait for their callers.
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
  /** Allows the driver to send the `BEGIN` of a transaction in one message with its first statement, which saves a round trip. It does so only when the caller of `beginTransaction()` asks for it, as the ORM does for its own write of several statements. Default `false`. */
  readonly allowBeginWithFirstStatement?: boolean | undefined;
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
  readonly allowBeginWithFirstStatement: boolean;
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
    allowBeginWithFirstStatement: options.allowBeginWithFirstStatement ?? false,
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

/** Statements that cannot commit a part of their work before they fail, as a `CALL` or a `DO` can. */
const UNDONE_WHEN_IT_FAILS = /^\s*(?:select|insert|update|delete|merge|with|values|table)\b/i;

/**
 * Whether a statement that failed as stale can be sent again without repeating work, because the server refused it before it ran, or because it leaves nothing behind when it fails. A function or procedure that the statement calls can fail with the same codes, and even in the same routine of the server. The server then gives the error a context. It gives a refusal a context too when it logs parameters, so a `CALL` that is refused on such a server is not sent again, which is the safe side.
 */
function isSafeToSendAgain(error: unknown, sql: string): boolean {
  const cause = SqlQueryError.is(error) ? error.cause : undefined;
  if (!isPostgresError(cause) || cause.where === undefined) return true;
  return cause.routine === 'RevalidateCachedQuery' && UNDONE_WHEN_IT_FAILS.test(sql);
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

/** Normalizes an error for a caller. The liveness check doesn't use it, because its time limit isn't the caller's `query_timeout`. */
function normalizeErrorForCaller(client: ClientBase, error: unknown): Error {
  // Returned unchanged: the driver closes the connection after this error, so normalizing it could turn it into a plain connection error, and hide that the statement may be stored.
  if (isUnexpectedAnswersError(error)) return error;
  const normalized = normalizePgClientError(client, error);
  return SqlConnectionError.is(normalized) ? normalized : describeQueryTimeout(normalized);
}

function normalizeStatementError(client: ClientBase, error: unknown): Error {
  if (isTransactionClosedError(error)) return error;
  const normalized = normalizeErrorForCaller(client, error);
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

function unansweredTransactionClosure(): SqlConnectionError {
  return new SqlConnectionError(
    'The Postgres driver closed a connection on which a transaction may still be open: the server did not confirm its start or its end.',
  );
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

const transactionEndings = new WeakMap<ClientBase, number>();

function transactionEndingsOn(client: ClientBase | undefined): number {
  return client === undefined ? 0 : (transactionEndings.get(client) ?? 0);
}

/** Sends a statement that ends a transaction or savepoint. It takes its place on the client when it is called, behind the statements sent before it, and closes the queries that are still being read. From then on none of those is sent a second time: it would run after the end, outside the transaction. */
async function endTransactionOn(
  client: ClientBase,
  send: () => Promise<void>,
  onSettled: () => void = () => {},
): Promise<void> {
  transactionEndings.set(client, transactionEndingsOn(client) + 1);
  const locking = acquireClientQueryLock(client);
  const ending = closeHalfReadQueries(client);
  const releaseLock = await locking;
  ending.turnHasCome();
  try {
    assertClientUsable(client);
    await send();
  } finally {
    onSettled();
    ending.settled();
    releaseLock();
  }
}

abstract class PostgresQueryable<C extends PoolClient | Client = PoolClient | Client>
  implements SqlQueryable, Pick<Required<SqlQueryable>, 'queryAll'>
{
  abstract acquireClient(): Promise<C>;
  abstract releaseClient(client: C): Promise<void>;

  protected readonly options: ConnectionOptions;

  constructor(options: ConnectionOptions) {
    this.options = options;
  }

  /** The client the caller holds. A statement on it takes the client's lock without waiting for anything first, so a `ROLLBACK` called after the statement cannot be sent before it. */
  protected heldClient(): C | undefined {
    return undefined;
  }

  /** Asked under the client's query lock, right before a statement is sent. */
  protected assertUsable(client: ClientBase): void {
    assertClientUsable(client);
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
    yield* this.withStaleHandleStreamRetry<Row>(
      request.sql,
      preparedStatementHandle,
      name,
      (name) => this.runQuery<Row>(request, name),
    );
  }

  /** Answers with every row unless cursors are on. It waits as often as `execute()` does before it reaches the client, so that statements that start together are sent in the order they start. */
  queryAll(request: SqlExecuteRequest): Promise<SqlQueryResult> | undefined {
    if (!this.options.cursorDisabled) return undefined;
    const preparedStatementHandle = request.preparedStatementHandle;
    if (preparedStatementHandle === undefined || !this.options.preparedStatementsEnabled) {
      return this.runQueryAll(request);
    }
    const name = this.preparedStatementName(preparedStatementHandle);
    return this.withStaleHandleRetry(request.sql, preparedStatementHandle, name, (name) =>
      this.runQueryAll(request, name),
    );
  }

  private async runQueryAll(request: SqlExecuteRequest, name?: string): Promise<SqlQueryResult> {
    const client = this.heldClient() ?? (await this.acquireClient());
    let answer: PgAnswer;
    try {
      // Only pg's own client is asked for lists: another may not know them, and code around a client may read the rows as objects. In lists, pg gives a value that came as binary as a text, and in objects as a Buffer.
      const rowMode = hasQueryOfPg(client) && !readsBinary(client) ? 'array' : undefined;
      answer = await this.fetchBuffered(client, request.sql, request.params, name, rowMode);
    } catch (error) {
      throw normalizeStatementError(client, error);
    } finally {
      await this.releaseClient(client);
    }
    return { columns: answer.fields?.map(({ name }) => name) ?? [], rows: answer.rows };
  }

  async execute(request: SqlExecuteRequest): Promise<SqlStatementStats> {
    const preparedStatementHandle = request.preparedStatementHandle;
    if (preparedStatementHandle === undefined || !this.options.preparedStatementsEnabled) {
      return await this.runExecute(request);
    }
    const name = this.preparedStatementName(preparedStatementHandle);
    return await this.withStaleHandleRetry(request.sql, preparedStatementHandle, name, (name) =>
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
    sql: string,
    preparedStatementHandle: PreparedStatementHandle,
    name: string,
    attempt: (name: string) => Promise<Result>,
  ): Promise<Result> {
    const endings = transactionEndingsOn(this.heldClient());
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
      if (!isSafeToSendAgain(error, sql)) {
        throw error;
      }
      if (transactionEndingsOn(this.heldClient()) !== endings) {
        throw error;
      }
      try {
        return await attempt(retryName);
      } catch (retryError) {
        throw prepareFailedError(retryError, retryName);
      }
    }
  }

  private async *withStaleHandleStreamRetry<Row>(
    sql: string,
    preparedStatementHandle: PreparedStatementHandle,
    name: string,
    attempt: (name: string) => AsyncIterable<Row>,
  ): AsyncIterable<Row> {
    const stream = await this.withStaleHandleRetry(
      sql,
      preparedStatementHandle,
      name,
      async (name) => {
        const iterator = attempt(name)[Symbol.asyncIterator]();
        return { iterator, first: await iterator.next() };
      },
    );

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
    const client = this.heldClient() ?? (await this.acquireClient());
    try {
      const releaseLock = await acquireClientQueryLock(client);
      try {
        this.assertUsable(client);
        const result = await sendStatement(client, {
          name,
          text: request.sql,
          values: blindCast<
            unknown[],
            'pg query types require a mutable array but pg does not mutate execution params'
          >(request.params ?? []),
        });
        clearFailureUnlessEmptyStatement(client, result);
        dropRows(client, result);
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

  private runQuery<Row>(request: SqlExecuteRequest, name?: string): AsyncIterable<Row> {
    return this.options.cursorDisabled
      ? this.runBuffered<Row>(request, name)
      : this.runThroughCursor<Row>(request, this.options.cursorBatchSize, name);
  }

  private async *runBuffered<Row>(request: SqlExecuteRequest, name?: string): AsyncIterable<Row> {
    const client = this.heldClient() ?? (await this.acquireClient());
    let rows: ReadonlyArray<Record<string, unknown>>;
    try {
      const answer = await this.fetchBuffered(client, request.sql, request.params, name);
      rows = blindCast<ReadonlyArray<Record<string, unknown>>, 'pg does not type query rows'>(
        answer.rows,
      );
    } catch (error) {
      throw normalizeStatementError(client, error);
    } finally {
      await this.releaseClient(client);
    }
    for (const row of rows) {
      yield blindCast<Row, 'postgres query rows are dynamically shaped'>(row);
    }
  }

  private async *runThroughCursor<Row>(
    request: SqlExecuteRequest,
    cursorBatchSize: number,
    name?: string,
  ): AsyncIterable<Row> {
    const client = this.heldClient() ?? (await this.acquireClient());
    try {
      // A cursor occupies the connection for the stream's whole lifetime,
      // so the lock spans it (BEGIN…COMMIT included); released in `finally`
      // on completion, stream error, and consumer abandonment.
      const releaseLock = await acquireClientQueryLock(client);
      let inTransaction: HalfReadQuery | undefined;
      const leaveClient = () => {
        registered.delete(close);
        releaseLock();
      };
      const closeWithTransaction = (cursor: Cursor<unknown>) => {
        inTransaction = new HalfReadQuery(client, () => closeCursor(client, cursor), leaveClient);
        return inTransaction;
      };
      const stream = this.streamWithPortalProtection(
        client,
        request,
        cursorBatchSize,
        name,
        // A query sent on a driver with a single client is not in the transaction that is open on that client.
        this.heldClient() === undefined ? undefined : closeWithTransaction,
      )[Symbol.asyncIterator]();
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
            await stream.return?.();
          } finally {
            inTransaction?.forget();
            leaveClient();
          }
        })());
      registered.add(close);
      // Once the end of the transaction has closed the query, the client belongs to others.
      const assertUsableWhileOpen = () => {
        if (!inTransaction?.closedByEnd) this.assertUsable(client);
      };
      const noteSuccessWhileOpen = () => {
        if (!inTransaction?.closedByEnd) firstFailureSinceLastSuccess.delete(client);
      };
      try {
        this.assertUsable(client);
        while (true) {
          assertUsableWhileOpen();
          const next = await stream.next();
          assertUsableWhileOpen();
          if (next.done) break;
          yield blindCast<Row, 'postgres cursor rows are dynamically shaped'>(next.value);
        }
        noteSuccessWhileOpen();
      } finally {
        await close();
      }
    } catch (error) {
      throw normalizeStatementError(client, error);
    } finally {
      await this.releaseClient(client);
    }
  }

  async explain(request: SqlExecuteRequest): Promise<SqlExplainResult> {
    // SQL is generated by Prisma 8 planners (or validated raw paths), so
    // EXPLAIN prefixing preserves the same statement semantics.
    const text = `EXPLAIN (FORMAT JSON) ${request.sql}`;
    const client = this.heldClient() ?? (await this.acquireClient());
    try {
      const releaseLock = await acquireClientQueryLock(client);
      try {
        this.assertUsable(client);
        const statement =
          request.params === undefined ? { text } : { text, values: [...request.params] };
        const result = await sendSeparatelyFromBegin(client, statement).catch(
          rethrowStatementError(client),
        );
        firstFailureSinceLastSuccess.delete(client);
        return {
          rows: blindCast<ReadonlyArray<Record<string, unknown>>, 'pg does not type query rows'>(
            takeRows(client, result),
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
    name: string | undefined,
    openInTransaction: ((cursor: Cursor<unknown>) => HalfReadQuery) | undefined,
  ): AsyncIterable<Record<string, unknown>> {
    if (this.inExplicitTransaction()) {
      yield* this.executeWithCursor(
        client,
        request.sql,
        request.params,
        cursorBatchSize,
        name,
        openInTransaction,
      );
      return;
    }

    // The caller (runQuery) already holds the per-client query lock for the
    // whole stream span, so the BEGIN…COMMIT wrap cannot interleave with any
    // other query on this client.
    await sendBegin(client, 'BEGIN');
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
      await sendCommitOrRollback(client, 'COMMIT');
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
    name: string | undefined,
    openInTransaction?: (cursor: Cursor<unknown>) => HalfReadQuery,
  ): AsyncIterable<Record<string, unknown>> {
    const values = blindCast<
      unknown[],
      'pg cursor types require a mutable array but pg does not mutate execution params'
    >(params ?? []);
    const config = { types: serverTextTypes };
    const query =
      name === undefined
        ? new Cursor<Record<string, unknown>>(sql, values, config)
        : new NamedCursor<Record<string, unknown>>({ name, text: sql, values, config });
    // A cursor that fails between two reads, as when `query_timeout` passes, answers the next read as if there were no more rows, and says why only in this event.
    let failure: { readonly error: unknown } | undefined;
    query.on('error', (error: unknown) => {
      failure ??= { error };
    });
    const sent = await sendCursor(client, Object.assign(query, config));
    // Awaited, because what wraps `query()` may answer with a promise of the cursor.
    const cursor: unknown = await sent.answer;
    if (!isOpenCursor(cursor)) {
      if (hasRows(cursor)) {
        const all = [...cursor.rows];
        // The rows are here, so the end of the transaction needs no cursor to close, and must not wait for the caller either.
        await openInTransaction?.(query).read(Number.POSITIVE_INFINITY, async () => all);
        yield* all;
        return;
      }
      await closeCursor(client, query);
      if (Array.isArray(cursor) && cursor.length > 0 && cursor.every(hasRows)) {
        throw multipleStatementsError(cursor.length);
      }
      throw cursorNotReturnedError();
    }

    const inTransaction = openInTransaction?.(cursor);
    const read = async (size: number) => {
      const rows = await readCursor(client, cursor, size);
      if (failure !== undefined) throw failure.error;
      return rows;
    };
    try {
      while (true) {
        const rows = await (inTransaction === undefined
          ? read(cursorBatchSize)
          : inTransaction.read(cursorBatchSize, read));
        if (rows.length === 0) {
          break;
        }

        for (const row of rows) {
          yield row;
        }
      }
    } finally {
      if (inTransaction?.closedByEnd) await inTransaction.closed();
      else await closeCursor(client, cursor);
    }
  }

  // Returns every row, so that the caller can release its pool lease before it hands over the rows.
  private async fetchBuffered(
    client: PoolClient | Client,
    sql: string,
    params: readonly unknown[] | undefined,
    name?: string,
    rowMode?: 'array',
  ): Promise<PgAnswer> {
    const config: QueryConfig & { rowMode?: 'array' } = {
      name,
      text: sql,
      values: blindCast<
        unknown[],
        'pg query types require a mutable array but pg does not mutate execution params'
      >(params ?? []),
      types: serverTextTypes,
      ...ifDefined('rowMode', rowMode),
    };
    const releaseLock = await acquireClientQueryLock(client);
    try {
      this.assertUsable(client);
      const result = await sendStatement(client, config);
      clearFailureUnlessEmptyStatement(client, result);
      if (Array.isArray(result)) throw multipleStatementsError(result.length);
      return { fields: result.fields, rows: takeRows(client, result) };
    } finally {
      releaseLock();
    }
  }
}

/** A queryable on a client the caller holds. */
abstract class PostgresHeldQueryable extends PostgresQueryable {
  protected readonly client: PoolClient | Client;

  constructor(client: PoolClient | Client, options: ConnectionOptions) {
    super(options);
    this.client = client;
  }

  protected override heldClient(): PoolClient | Client {
    return this.client;
  }

  override acquireClient(): Promise<PoolClient | Client> {
    return Promise.resolve(this.client);
  }

  override releaseClient(_client: PoolClient | Client): Promise<void> {
    return Promise.resolve();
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

/** The key of the option by which the ORM asks `beginTransaction()` to hold the `BEGIN` back. It is a registered symbol, so that packages share it without exporting it, also when one is installed twice. */
const beginWithFirstStatementKey = Symbol.for('@prisma/begin-with-first-statement');

/** The key under which a transaction tells the runtime what became of a `BEGIN` that was held back. `SqlConnection.beginTransaction` describes each value. */
const heldBeginState = Symbol.for('@prisma/held-begin-state');

type ReportedHeldBeginState =
  | 'start-not-failed'
  | 'start-failed-nothing-stored'
  | 'start-failed-first-statement-may-be-stored';

function endedBeforeStartError(): DriverRuntimeError {
  return notConnectedError(
    'The transaction can no longer be used.',
    'It was ended, or its connection was released, before its first statement. Its BEGIN was never sent, so a statement would run outside the transaction. Nothing of it is stored.',
    [
      {
        kind: 'user-choice',
        label: 'Begin a new transaction, and end it before you release its connection.',
      },
    ],
  );
}

function asksForHeldBegin(start: SqlTransactionOptions | undefined): boolean {
  return start !== undefined && Reflect.get(start, beginWithFirstStatementKey) === true;
}

class PostgresConnectionImpl extends PostgresHeldQueryable implements SqlConnection {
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
    super(connection, options);
    this.#onRelease = onRelease;
    this.#onDestroy = onDestroy;
    this.#txState = txState ?? { open: false, unfinishedOnServer: false };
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
    let heldBegin: HeldBegin | undefined;
    const releaseLock = await acquireClientQueryLock(this.client);
    try {
      assertClientUsable(this.client);
      if (
        this.options.allowBeginWithFirstStatement &&
        asksForHeldBegin(start) &&
        canHoldBegin(this.client)
      ) {
        heldBegin = holdBegin(this.client, sql, () => {
          this.#txState.unfinishedOnServer = true;
        });
      } else {
        this.#txState.unfinishedOnServer = true;
        try {
          await sendBegin(this.client, sql);
        } catch (error) {
          if (isPostgresError(error)) this.#txState.unfinishedOnServer = false;
          throw normalizeErrorForCaller(this.client, error);
        }
      }
      firstFailureSinceLastSuccess.delete(this.client);
    } finally {
      releaseLock();
    }
    this.#txState.open = true;
    return new PostgresTransactionImpl(
      this.client,
      this.options,
      () => {
        this.#txState.open = false;
      },
      () => {
        this.#txState.unfinishedOnServer = false;
      },
      heldBegin,
    );
  }

  async release(): Promise<void> {
    const conn = this.client;
    if (dropHeldBegin(conn)) this.#txState.open = false;
    if (!canBeReleased(conn)) {
      return this.destroy(unansweredTransactionClosure());
    }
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

    const conn = this.client;
    dropHeldBegin(conn);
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

class PostgresTransactionImpl extends PostgresHeldQueryable implements SqlTransaction {
  #onSettled: (() => void) | undefined;
  readonly #onEnded: () => void;
  readonly #heldBegin: Pick<HeldBegin, 'state'> | undefined;

  constructor(
    connection: PoolClient | Client,
    options: ConnectionOptions,
    onSettled: () => void,
    onEnded: () => void,
    heldBegin: Pick<HeldBegin, 'state'> | undefined,
  ) {
    super(connection, options);
    this.#onSettled = onSettled;
    this.#onEnded = onEnded;
    this.#heldBegin = heldBegin;
  }

  protected override inExplicitTransaction(): boolean {
    return true;
  }

  get [heldBeginState](): ReportedHeldBeginState | undefined {
    if (this.#heldBegin === undefined) return undefined;
    const { state } = this.#heldBegin;
    if (
      state === 'start-failed-nothing-stored' ||
      state === 'start-failed-first-statement-may-be-stored'
    )
      return state;
    return state === 'held' && hasLostConnection(this.client)
      ? 'start-failed-nothing-stored'
      : 'start-not-failed';
  }

  protected override assertUsable(client: ClientBase): void {
    if (this.#heldBegin?.state === 'dropped') throw endedBeforeStartError();
    super.assertUsable(client);
  }

  /** Ends a transaction whose `BEGIN` was never sent, without sending anything. Returns false when it was sent, and the caller has to send the end. */
  #endIfBeginNotSent(): boolean {
    const state = this.#heldBegin?.state;
    if (state === 'held') dropHeldBegin(this.client);
    return state === 'held' || state === 'dropped';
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
    await endTransactionOn(
      this.client,
      async () => {
        if (this.#endIfBeginNotSent()) return this.#onEnded();
        const result = await sendCommitOrRollback(this.client, 'COMMIT').catch(
          rethrowClientError(this.client),
        );
        this.#onEnded();
        if (result.command === 'ROLLBACK') {
          throw transactionRolledBackError(firstFailureSinceLastSuccess.get(this.client));
        }
      },
      () => this.#settle(),
    );
  }

  async rollback(): Promise<void> {
    await endTransactionOn(
      this.client,
      async () => {
        if (this.#endIfBeginNotSent()) return this.#onEnded();
        await sendCommitOrRollback(this.client, 'ROLLBACK').catch(rethrowClientError(this.client));
        this.#onEnded();
      },
      () => this.#settle(),
    );
  }

  async savepoint(name: string): Promise<SqlTransaction> {
    if (this.#heldBegin?.state === 'dropped') throw endedBeforeStartError();
    return openPostgresSavepoint(this.client, this.options, name);
  }
}

class PostgresSavepointImpl extends PostgresHeldQueryable implements SqlTransaction {
  readonly #name: string;

  constructor(connection: PoolClient | Client, options: ConnectionOptions, name: string) {
    super(connection, options);
    this.#name = name;
  }

  protected override inExplicitTransaction(): boolean {
    return true;
  }

  async commit(): Promise<void> {
    await endSavepoint(this.client, `RELEASE SAVEPOINT ${this.#name}`);
  }

  async rollback(): Promise<void> {
    // Without an answer, a later COMMIT could store what this should have undone.
    await endSavepoint(this.client, `ROLLBACK TO SAVEPOINT ${this.#name}`, sendCommitOrRollback);
  }

  async savepoint(name: string): Promise<SqlTransaction> {
    return openPostgresSavepoint(this.client, this.options, name);
  }
}

async function sendSavepointStatement(
  connection: PoolClient | Client,
  sql: string,
  send: typeof sendCommitOrRollback = sendSeparatelyFromBegin,
): Promise<void> {
  await send(connection, sql).catch(rethrowStatementError(connection));
  firstFailureSinceLastSuccess.delete(connection);
}

function endSavepoint(
  connection: PoolClient | Client,
  sql: string,
  send?: typeof sendCommitOrRollback,
): Promise<void> {
  return endTransactionOn(connection, () => sendSavepointStatement(connection, sql, send));
}

async function openPostgresSavepoint(
  connection: PoolClient | Client,
  options: ConnectionOptions,
  name: string,
): Promise<PostgresSavepointImpl> {
  const releaseLock = await acquireClientQueryLock(connection);
  try {
    assertClientUsable(connection);
    await sendSavepointStatement(connection, `SAVEPOINT ${name}`);
  } finally {
    releaseLock();
  }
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
    let lastCheckFailure: SqlConnectionError | undefined;
    for (let pass = 1; ; pass++) {
      const client = await this.#checkOut();
      const verdict = this.#lastUse.verdict(client);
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
      const normalized = normalizeErrorForCaller(client, error);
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

  async releaseClient(client: PoolClient): Promise<void> {
    if (isMarkedUnusable(client)) evictClient(client, unansweredTransactionClosure());
    else client.release();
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
    if (!this.#txState.unfinishedOnServer && !isMarkedUnusable(this.directClient)) return;
    // Not awaited, and without a time limit: pg sends it before anything the application sends on its client from now on, however long the server takes, and drops a statement that times out before it is sent.
    rollBackWithoutWaiting(this.directClient);
  }

  // A pg.Client cannot be reused after its connection dies or a connect fails, so the driver
  // rejects instead of handing out the dead client.
  async acquireClient(): Promise<Client> {
    if (this.#connectFailure !== undefined) {
      throw this.#connectFailure;
    }
    if (this.#closed || hasLostConnection(this.directClient)) {
      throw clientUnusableError(
        this.directClient,
        'Postgres connection lost or closed. Create a new client to reconnect.',
        CREATE_A_NEW_CLIENT,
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

  // The one client cannot be replaced, so the driver closes with it, as after a failed rollback.
  async releaseClient(client: Client): Promise<void> {
    if (isMarkedUnusable(client)) {
      await this.#closeWhileHoldingLease({ waitForStatement: false }).catch(() => undefined);
    }
  }
}

export function createBoundDriverFromBinding(
  binding: PostgresBinding,
  cursorOpts: PostgresDriverCreateOptions['cursor'],
  extraOpts?: Pick<
    PostgresDriverCreateOptions,
    'preparedStatements' | 'sessionSettings' | 'allowBeginWithFirstStatement'
  >,
): SqlDriver<PostgresBinding> {
  const preparedStatements = extraOpts?.preparedStatements;
  const sessionSettings = extraOpts?.sessionSettings;
  const allowBeginWithFirstStatement = extraOpts?.allowBeginWithFirstStatement;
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
        allowBeginWithFirstStatement,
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
        allowBeginWithFirstStatement,
        sessionSettings,
      });
    case 'pgClient':
      if (hasLostConnection(binding.client)) {
        throw clientUnusableError(
          binding.client,
          'This pg client lost its connection or was given up by an earlier driver. Create a new client to reconnect.',
          CREATE_A_NEW_CLIENT,
        );
      }
      return new PostgresDirectDriverImpl({
        connect: {
          client: suppressIdleConnectionErrors(binding.client),
          ownedByDriver: binding.ownedByDriver,
        },
        cursor: cursorOpts,
        preparedStatements,
        allowBeginWithFirstStatement,
        sessionSettings,
      });
  }
}

type PgAnswer = Pick<PgQueryResult, 'fields' | 'rows'>;

/** pg answers a text with several statements with a list of results, once the server has run them all. */
function multipleStatementsError(results: number): DriverRuntimeError {
  const advice =
    'Send one statement with each raw query, inside db.transaction() when they belong together.';
  return Object.assign(
    driverError(
      'DRIVER.MULTIPLE_STATEMENTS',
      `The SQL text of this query holds several statements. PostgreSQL has run them and answered with ${results} results, but a query can return the rows of only one.`,
      { results },
    ),
    {
      why: 'A query returns the rows of one statement, and its text holds several.',
      fix: `${advice} What the statements wrote is stored, unless the transaction they ran in is rolled back, so check that before you send them again.`,
      nextActions: [
        {
          kind: 'user-choice' as const,
          label: 'Check what the statements have stored before you send them again',
        },
        { kind: 'edit-file' as const, label: advice },
      ],
    },
  );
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
    else await sendSeparatelyFromBegin(client, timedStatement({ text: '' }, timeLimitMillis));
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

/** Whether `client.query` opened the cursor it was given. A client that does not know cursors, such as pg-mem's, or a tracing library that passes on a plain copy of it, runs the statement at once instead. */
function isOpenCursor(answer: unknown): answer is Cursor<Record<string, unknown>> {
  return typeof answer === 'object' && answer !== null && 'read' in answer && 'close' in answer;
}

function hasRows(answer: unknown): answer is { readonly rows: readonly Record<string, unknown>[] } {
  return (
    typeof answer === 'object' && answer !== null && 'rows' in answer && Array.isArray(answer.rows)
  );
}

function readCursor<Row>(client: ClientBase, cursor: Cursor<Row>, size: number): Promise<Row[]> {
  return callbackToPromise<Row[]>((cb) => {
    const stopWatching = onConnectionLoss(client, (error) => cb(error, []));
    cursor.read(size, (err, rows) => {
      stopWatching();
      cb(err, rows);
    });
  });
}

/** Waits until the server has closed the cursor, or until it no longer can because the connection is lost, which the statement after the cursor then reports. */
function closeCursor(client: ClientBase, cursor: Cursor<unknown>): Promise<void> {
  if (hasEndedOrBroken(client)) return Promise.resolve();
  return callbackToPromise((cb) => {
    const stopWatching = onConnectionLoss(client, () => cb(null));
    cursor.close((err) => {
      stopWatching();
      cb(err);
    });
  });
}

function rethrowClientError(client: PoolClient | Client): (error: unknown) => never {
  return (error) => {
    throw normalizeErrorForCaller(client, error);
  };
}

function rethrowStatementError(client: PoolClient | Client): (error: unknown) => never {
  return (error) => {
    throw normalizeStatementError(client, error);
  };
}

function cursorNotReturnedError(): DriverRuntimeError {
  return Object.assign(
    driverError(
      'DRIVER.CURSOR_NOT_RETURNED',
      'The pg client was given a cursor, and its query() returned neither the cursor nor a result. The statement may have run.',
    ),
    {
      why: 'Something that wraps the query() method of the pg client, such as a tracing library, does not return what pg returned.',
      nextActions: [
        CHECK_WHAT_THE_STATEMENT_STORED,
        {
          kind: 'edit-file' as const,
          label:
            "Let the wrapper return what pg's query() returned, or create the Prisma client without the cursor option.",
        },
      ],
    },
  );
}

function transactionRolledBackError(cause: StatementFailure | undefined): DriverRuntimeError {
  const fix =
    'Let the error of the failed statement reject the transaction, or run a statement that may fail in a nested transaction (a savepoint), for example with tx.transaction(), and catch its error outside it.';
  return Object.assign(
    driverError(
      'DRIVER.TRANSACTION_ROLLED_BACK',
      `PostgreSQL rolled back the transaction instead of committing it, because an earlier statement in it failed. Nothing the transaction wrote was saved. ${fix}`,
    ),
    {
      why: 'An earlier statement in the transaction failed, and PostgreSQL then stores nothing of the transaction.',
      fix,
      nextActions: [{ kind: 'user-choice' as const, label: fix }],
      ...ifDefined('cause', cause),
    },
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
    {
      why: 'The server refused the prepared statement with a code that usually means that it is out of date (SQLSTATE 26000 or 0A000). The driver prepared it again, and the second attempt failed, too.',
      nextActions: [
        {
          kind: 'user-choice' as const,
          label: 'Read the cause, which is the error of the second attempt.',
        },
        CHECK_WHAT_THE_STATEMENT_STORED,
      ],
      cause,
    },
  );
}
