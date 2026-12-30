import { EventEmitter } from 'node:events';
import type { Readable } from 'node:stream';
import { CliStructuredError } from '@internal/errors/control';
import { errorRuntime } from '@internal/errors/execution';
import type { SessionSettings } from '@internal/framework-components/components';
import type { RuntimeDriverInstance } from '@internal/framework-components/execution';
import type {
  SqlConnection,
  SqlDriver,
  SqlDriverState,
  SqlExecuteRequest,
  SqlQueryable,
  SqlStatementStats,
  SqlTransaction,
  SqlTransactionOptions,
} from '@internal/sql-relational-core/ast';
import { validateMysqlIsolationLevel } from '@internal/target-mysql/runtime';
import { blindCast } from '@internal/utils/casts';
import { createPool, type Pool, type PoolConnection } from 'mariadb';
import { mysqlDriverCapabilities } from '../capabilities';
import { acquireClientQueryLock } from '../client-query-lock';
import {
  type MysqlPoolOptions,
  mysqlPoolIdleTimeoutMillis,
  mysqlPoolOptions,
} from '../connection-options';
import {
  connectingCannotSucceed,
  isFatal,
  type MysqlServer,
  normalizeMysqlError,
} from '../normalize-error';
import { SessionSettingsGuard } from '../session-settings';
import { statementFor } from '../statement';
import { Canceller, type CancelOutcome } from './canceller';
import { RowStream, type StoppedStream, type TransactionEnding } from './row-stream';

/** Where the runtime driver connects: a `mysql://` URL. */
export type MysqlBinding = { readonly kind: 'url'; readonly url: string };

export type MysqlRuntimeDriver<TargetId extends string = 'mysql'> = RuntimeDriverInstance<
  'sql',
  TargetId
> &
  SqlDriver<MysqlBinding>;

export interface MysqlDriverCreateOptions {
  /** Stream each query's rows as they arrive, instead of reading the whole result before the first row, which is the default, as on Postgres without a cursor. */
  readonly stream?: boolean | undefined;
  readonly poolOptions?: MysqlPoolOptions | undefined;
  /** The session settings the stack's target declares, which every connection starts with. */
  readonly sessionSettings?: SessionSettings | undefined;
}

function notConnected(message: string) {
  return errorRuntime('DRIVER.NOT_CONNECTED', message, {
    fix: 'Call connect(binding) before running queries, and do not use the driver after close().',
  });
}

/** Runs `request` on `client` in one round trip and returns its result: its `?N` placeholders written as `?`, and its values handed to the package, which writes them into the statement. Throws the package's error as it is. */
async function run(
  client: PoolConnection,
  request: SqlExecuteRequest,
  displayName: string,
): Promise<unknown> {
  const { sql, values } = statementFor(client, request.sql, request.params ?? [], displayName);
  return client.query(sql, values);
}

/** Starts streaming the rows of `request` on `client`, sent as {@link run} sends it. Throws the error to report, after noting in `outcome` whether it left the client unusable. */
function startStream(
  client: PoolConnection,
  request: SqlExecuteRequest,
  outcome: Outcome,
  server: MysqlServer,
): Readable {
  try {
    const { sql, values } = statementFor(
      client,
      request.sql,
      request.params ?? [],
      server.displayName,
    );
    return client.queryStream(sql, values);
  } catch (error) {
    settle(error, outcome, server);
  }
}

/** What a statement's result reports: the rows it changed, and, when it changed one row, the value MySQL numbered for it. MySQL reports 0 when it numbered none. */
function statementStats(result: unknown): SqlStatementStats {
  if (typeof result !== 'object' || result === null) return { affectedRows: 0 };
  const affectedRows =
    'affectedRows' in result && typeof result.affectedRows === 'number' ? result.affectedRows : 0;
  const insertId = 'insertId' in result ? result.insertId : undefined;
  return affectedRows === 1 &&
    (typeof insertId === 'bigint' || typeof insertId === 'number') &&
    insertId > 0
    ? { affectedRows, insertId: String(insertId) }
    : { affectedRows };
}

/** What a statement reports back to whoever released its client: whether the client may be broken and must be destroyed. */
interface Outcome {
  destroy: boolean;
}

/** The error to report for `error`, after noting in `outcome` whether it left the client unusable. */
function settle(error: unknown, outcome: Outcome, server: MysqlServer): never {
  if (isFatal(error)) outcome.destroy = true;
  throw normalizeMysqlError(error, server);
}

function cancelNotConfirmed(displayName: string) {
  const runAgain = `If this happened in a transaction, run all of it again. Its commit was not sent, and ${displayName} rolls it back when the connection is closed. A statement that commits immediately, such as CREATE TABLE, has stored what the transaction wrote before it, so check that first.`;
  const release =
    'If you took the connection yourself with connection(), release it, which closes it, and go on with another one. If you used db.transaction(), you have nothing to release.';
  return new CliStructuredError(
    'DRIVER.NOT_CONNECTED',
    `A cancel on this ${displayName} connection could not be confirmed, so the connection can no longer be used`,
    {
      why: `A query on this connection was stopped before all its rows had been read, because your code read no further or because its transaction ended. So the driver cancelled the query with KILL QUERY. ${displayName} did not answer that in time. The cancel may still arrive and would interrupt whatever statement the connection runs then, so the driver sends no more statements on it.`,
      fix: `${runAgain} ${release}`,
      nextActions: [
        { kind: 'user-choice', label: runAgain },
        { kind: 'user-choice', label: release },
      ],
    },
  );
}

function connectionReleased(displayName: string) {
  const awaitFirst =
    'If you took the connection yourself with connection(), send statements on it only until you release it, and await each one before release().';
  const readTheOther =
    'If this happened in db.transaction(), look at the error that db.transaction() rejects with. If the transaction ran out of time, give it a longer timeout or less to do.';
  return new CliStructuredError('DRIVER.NOT_CONNECTED', `${displayName} connection was released`, {
    why: 'The connection was released or closed before this statement was sent, while it waited for its turn, or while its rows were still being read. release() and destroy() do that, and so does Prisma when db.transaction() runs out of time or cannot end its transaction.',
    fix: `${awaitFirst} ${readTheOther}`,
    nextActions: [
      { kind: 'edit-file', label: awaitFirst },
      { kind: 'user-choice', label: readTheOther },
    ],
  });
}

/** Whether a statement that is still sending rows may be cancelled when nobody reads them any more. A cancelled statement leaves nothing it wrote, so one that may write, such as MariaDB's `INSERT ... RETURNING` or a `CALL`, runs to its end instead. */
function mayBeCancelled(sql: string): boolean {
  return /^[\s(]*(?:select|with|values|table)\b/i.test(sql);
}

/**
 * Cancels the statement running on a connection, by its MySQL thread id, from another connection: MySQL cannot cancel a statement on its own connection. Resolves whether the cancel was sent. Never rejects.
 */
type CancelStatement = (threadId: number | null) => Promise<CancelOutcome>;

/** Takes a `KILL QUERY` that the server confirmed but that came too late for its statement. MariaDB can keep it for the next statement on the connection, which would fail in its place. */
async function absorbLateCancel(client: PoolConnection): Promise<void> {
  await client.query('DO 0').catch(() => undefined);
}

abstract class MysqlQueryable implements SqlQueryable {
  protected abstract acquireClient(): Promise<PoolConnection>;
  protected abstract releaseClient(client: PoolConnection, outcome: Outcome): Promise<void>;
  /** Whether the caller holds the client, so its session must survive a stream the caller stops early. */
  protected abstract readonly holdsClient: boolean;
  protected abstract readonly cancelStatement: CancelStatement;

  constructor(
    protected readonly streams: boolean,
    protected readonly server: MysqlServer,
  ) {}

  protected get displayName(): string {
    return this.server.displayName;
  }

  /** Records a stream that is open, and returns the call that records its end. */
  protected streamOpened(_stream: RowStream): () => void {
    return () => {};
  }

  /** The `COMMIT`, `ROLLBACK`, `RELEASE` or `ROLLBACK TO` that waits for its turn on the client, if one does. A stream that gets its turn before it was sent before it. */
  protected get waitingEnd(): TransactionEnding | undefined {
    return undefined;
  }

  /** Takes the client's lock, which keeps statements on it one at a time in the order sent. */
  protected lockClient(client: PoolConnection): Promise<() => void> {
    return acquireClientQueryLock(client);
  }

  /** Runs one statement that is not a stream, under the client's lock. */
  protected runStatement<T>(work: () => Promise<T>): Promise<T> {
    return work();
  }

  /** Whether the client went back to the pool under this queryable, so it must send nothing more on it. */
  protected get handedBack(): boolean {
    return false;
  }

  async *query<Row = Record<string, unknown>>(request: SqlExecuteRequest): AsyncIterable<Row> {
    if (this.streams) {
      yield* this.#streamRows<Row>(request);
      return;
    }
    const result = await this.#runReleasing(request);
    for (const row of Array.isArray(result) ? result : []) {
      yield blindCast<
        Row,
        'the package returns the rows the statement produces, shaped by the query'
      >(row);
    }
  }

  async execute(request: SqlExecuteRequest): Promise<SqlStatementStats> {
    return statementStats(await this.#runReleasing(request));
  }

  async #runReleasing(request: SqlExecuteRequest): Promise<unknown> {
    const client = await this.acquireClient();
    const outcome: Outcome = { destroy: false };
    try {
      const releaseLock = await this.lockClient(client);
      try {
        return await this.runStatement(() => run(client, request, this.displayName));
      } finally {
        releaseLock();
      }
    } catch (error) {
      settle(error, outcome, this.server);
    } finally {
      await this.releaseClient(client, outcome);
    }
  }

  /**
   * Streams the rows of `request` as they arrive; the package pauses the socket while the caller is busy. When the caller stops reading early, {@link RowStream.stopForReader} ends the statement. A fatal error, such as a lost connection, destroys the client.
   */
  async *#streamRows<Row>(request: SqlExecuteRequest): AsyncGenerator<Row> {
    const client = await this.acquireClient();
    const outcome: Outcome = { destroy: false };
    let releaseLock: () => void;
    try {
      releaseLock = await this.lockClient(client);
    } catch (error) {
      await this.releaseClient(client, outcome);
      throw error;
    }
    try {
      const stream = new RowStream({
        rows: startStream(client, request, outcome, this.server),
        mayWrite: !mayBeCancelled(request.sql),
        cancel: () => this.cancelStatement(client.threadId),
        onStopped: (stopped) => this.#streamStopped(client, stopped, outcome),
        freeClient: () => {
          streamClosed();
          releaseLock();
        },
      });
      const streamClosed = this.streamOpened(stream);
      let settled = false;
      let failure: unknown;
      try {
        while (true) {
          const next = await stream.next();
          const end = this.waitingEnd;
          if (end !== undefined && !next.done) void stream.stopForEnd(end);
          if (next.done) break;
          yield blindCast<
            Row,
            'the package streams the rows the statement produces, shaped by the query'
          >(next.value);
        }
        settled = true;
      } catch (error) {
        settled = true;
        if (stream.refusedWith(error)) throw error;
        settle(error, outcome, this.server);
      } finally {
        const stoppedByReader = !settled && !stream.isStopped;
        if (!settled) {
          const stopped = await stream.stopForReader();
          if (stoppedByReader) failure = stream.failureOf(stopped);
        }
        streamClosed();
        if (failure !== undefined) settle(failure, outcome, this.server);
      }
    } finally {
      releaseLock();
      await this.releaseClient(client, outcome);
    }
  }

  /**
   * Runs when a stream that was stopped has ended, whoever stopped it: a caller who read no further, the end of the transaction, or the release of the connection. A read whose rows were still arriving was cancelled with `KILL QUERY`, so that a large result is not downloaded only to be thrown away; MySQL does not say how many rows remain. `KILL QUERY` ends only the statement: the session survives, and in a transaction MySQL rolls back only that statement. The client is never destroyed while its statement runs: the package's `destroy()` would send `KILL` itself, on a connection whose failure it does not handle.
   */
  async #streamStopped(
    client: PoolConnection,
    { cancel, interrupted, error }: StoppedStream,
    outcome: Outcome,
  ): Promise<void> {
    if (isFatal(error)) outcome.destroy = true;
    if (cancel === 'sent' && !interrupted && !outcome.destroy) await absorbLateCancel(client);
    if (cancel === 'unconfirmed') this.cancelUnconfirmed(outcome);
  }

  /**
   * A cancel that went out without an answer may still reach MySQL and interrupt the next statement on the client, so the client must not serve another caller. Once its rest has been read, nothing is receiving on it, so closing it sends no `KILL` of the package's own; a late `KILL QUERY` then finds no thread.
   */
  protected cancelUnconfirmed(outcome: Outcome): void {
    outcome.destroy = true;
  }
}

/** The state of a held connection, shared by the connection and its transactions as the Postgres driver shares its transaction state. */
interface HeldState {
  /** The streams open on the client, which a release or destroy cancels and reads to their end, and the end of a transaction closes. */
  readonly streams: Set<RowStream>;
  /** The `COMMIT`, `ROLLBACK`, `RELEASE` and `ROLLBACK TO` that wait for their turn on the client. */
  readonly waitingEnds: Set<TransactionEnding>;
  /** Set once a cancel on the client went out without an answer: a late `KILL QUERY` could interrupt a later statement, so the release closes the connection instead of returning it. */
  cancelUnconfirmed: boolean;
  /** The statements that are not streams and hold the client's lock, which a release lets finish. */
  readonly running: Set<Promise<unknown>>;
  readonly cancel: CancelStatement;
  readonly server: MysqlServer;
  /** Settles once the connection is released or destroyed, which refuses every statement sent or still waiting for the client's lock. */
  readonly handedBack: { done: boolean; readonly signal: Promise<never>; refuse(): void };
}

function handedBackState(displayName: string): HeldState['handedBack'] {
  let refuse: () => void = () => {};
  const signal = new Promise<never>((_, reject) => {
    refuse = () => reject(connectionReleased(displayName));
  });
  signal.catch(() => undefined);
  const state = {
    done: false,
    signal,
    refuse: () => {
      state.done = true;
      refuse();
    },
  };
  return state;
}

/**
 * A queryable on a connection the caller holds, whose statements all run on the same session, in the order they are sent, under the client's lock. A statement sent while a stream on the connection is open waits for that stream to end; one awaited inside the stream's own loop never finishes, as on Postgres with a cursor.
 */
abstract class MysqlHeldQueryable extends MysqlQueryable {
  protected readonly holdsClient = true;

  protected get cancelStatement(): CancelStatement {
    return this.held.cancel;
  }

  protected override streamOpened(stream: RowStream): () => void {
    this.held.streams.add(stream);
    return () => this.held.streams.delete(stream);
  }

  protected override get waitingEnd(): TransactionEnding | undefined {
    const [end] = this.held.waitingEnds;
    return end;
  }

  protected override get handedBack(): boolean {
    return this.held.handedBack.done;
  }

  protected override cancelUnconfirmed(): void {
    this.held.cancelUnconfirmed = true;
  }

  /** Takes the client's lock, or fails once the connection is handed back, whether the statement was sent after that or was still waiting for the lock. A lock taken after that is given straight back. */
  protected override async lockClient(client: PoolConnection): Promise<() => void> {
    this.#refuseIfUnusable();
    const locking = acquireClientQueryLock(client);
    try {
      const releaseLock = await Promise.race([locking, this.held.handedBack.signal]);
      if (!this.held.handedBack.done && !this.held.cancelUnconfirmed) return releaseLock;
      releaseLock();
    } catch {
      void locking.then((releaseLock) => releaseLock());
    }
    this.#refuseIfUnusable();
    throw connectionReleased(this.displayName);
  }

  /** Refuses a statement on a connection that was handed back, or whose cancel went out without an answer: a late `KILL QUERY` would interrupt it. */
  #refuseIfUnusable(): void {
    if (this.held.handedBack.done) throw connectionReleased(this.displayName);
    if (this.held.cancelUnconfirmed) throw cancelNotConfirmed(this.displayName);
  }

  protected override runStatement<T>(work: () => Promise<T>): Promise<T> {
    const running = work();
    this.held.running.add(running);
    void running.then(
      () => this.held.running.delete(running),
      () => this.held.running.delete(running),
    );
    return running;
  }

  constructor(
    protected readonly client: PoolConnection,
    protected readonly held: HeldState,
    streams: boolean,
  ) {
    super(streams, held.server);
  }

  protected async acquireClient(): Promise<PoolConnection> {
    this.#refuseIfUnusable();
    return this.client;
  }

  protected async releaseClient(): Promise<void> {}

  /** Runs one of the package's transaction calls under the client's lock, taken as a statement takes it, so it keeps its place among the statements sent. */
  protected async underLock(
    call: () => Promise<void>,
    turnHasCome: () => unknown = () => {},
  ): Promise<void> {
    let releaseLock: () => void;
    try {
      releaseLock = await this.lockClient(await this.acquireClient());
    } finally {
      turnHasCome();
    }
    try {
      await this.runStatement(call);
    } catch (error) {
      throw normalizeMysqlError(error, this.server);
    } finally {
      releaseLock();
    }
  }

  /** Runs a call that ends a transaction or savepoint. It keeps its place behind the statements sent before it, but closes the streams that callers are still reading, so that it does not wait for those callers. An end that `keeps` the work is not sent when one of them was a write that failed on a row nobody had read: no one else would learn of it. */
  protected endUnderLock(keeps: boolean, call: () => Promise<void>): Promise<void> {
    let settled = () => {};
    const answered = new Promise<void>((resolve) => {
      settled = resolve;
    });
    const ending: TransactionEnding = { answered, failure: undefined };
    this.held.waitingEnds.add(ending);
    const ended = this.underLock(
      async () => {
        if (keeps && ending.failure !== undefined) throw ending.failure;
        await call();
      },
      () => this.held.waitingEnds.delete(ending),
    );
    for (const stream of this.held.streams) void stream.stopForEnd(ending);
    return ended.finally(settled);
  }
}

class MysqlConnectionImpl extends MysqlHeldQueryable implements SqlConnection {
  #onRelease: (() => void) | undefined;

  constructor(
    client: PoolConnection,
    streams: boolean,
    cancel: CancelStatement,
    onRelease: () => void,
    server: MysqlServer,
  ) {
    super(
      client,
      {
        streams: new Set(),
        waitingEnds: new Set(),
        cancelUnconfirmed: false,
        running: new Set(),
        cancel,
        server,
        handedBack: handedBackState(server.displayName),
      },
      streams,
    );
    this.#onRelease = onRelease;
  }

  #released(): void {
    const onRelease = this.#onRelease;
    this.#onRelease = undefined;
    onRelease?.();
  }

  async beginTransaction(start?: SqlTransactionOptions): Promise<SqlTransaction> {
    const isolationLevel =
      start?.isolationLevel === undefined
        ? undefined
        : validateMysqlIsolationLevel(start.isolationLevel);
    const statements = {
      ReadUncommitted: 'SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED',
      ReadCommitted: 'SET TRANSACTION ISOLATION LEVEL READ COMMITTED',
      RepeatableRead: 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ',
      Serializable: 'SET TRANSACTION ISOLATION LEVEL SERIALIZABLE',
    };
    await this.underLock(async () => {
      if (isolationLevel !== undefined) await this.client.query(statements[isolationLevel]);
      await this.client.beginTransaction();
    });
    return new MysqlTransactionImpl(this.client, this.held, this.streams);
  }

  /**
   * Returns the connection to the pool, as the Postgres driver's `release()` does. From then on the connection refuses every statement, those still waiting for its lock included, so none runs later in another caller's session. A statement that is not a stream and is already running finishes, as on Postgres. A stream still open, such as one the caller dropped, is cancelled and read to its end by the driver, or only read to its end when it may write, and `release()` rejects when such a write failed on a row nobody had read: the package's release sends `ROLLBACK` behind that statement and waits for it, which would otherwise never finish, where `pg`'s release does not wait on the server.
   */
  async release(): Promise<void> {
    if (this.held.handedBack.done) return;
    this.held.handedBack.refuse();
    let failure: unknown;
    try {
      for (const stream of this.held.streams) {
        const refusal = connectionReleased(this.displayName);
        failure ??= stream.failureOf(
          await stream.stopForRelease(refusal, { cancelsWrites: false }),
        );
      }
      await this.#runningSettled();
      if (this.held.cancelUnconfirmed) await this.#close();
      else await this.client.release();
    } finally {
      this.#released();
    }
    if (failure !== undefined) throw normalizeMysqlError(failure, this.server);
  }

  /** Closes the connection instead of returning it. It refuses every statement from then on, cancels whatever still runs and waits for it to end, so the package's `destroy()` never sends a `KILL` of its own. */
  async destroy(_reason?: unknown): Promise<void> {
    if (this.held.handedBack.done) return;
    this.held.handedBack.refuse();
    try {
      for (const stream of this.held.streams) {
        await stream.stopForRelease(connectionReleased(this.displayName), { cancelsWrites: true });
      }
      if (this.held.running.size > 0) await this.#cancelRunning();
      await this.#runningSettled();
      await this.#close();
    } finally {
      this.#released();
    }
  }

  /** Closes the client once the `ping` queued behind anything left on it has answered, so nothing is receiving and the package's `destroy()` sends no `KILL` of its own. */
  async #close(): Promise<void> {
    await this.client.ping().catch(() => undefined);
    this.client.destroy();
  }

  async #cancelRunning(): Promise<void> {
    if ((await this.held.cancel(this.client.threadId)) === 'unconfirmed') {
      this.held.cancelUnconfirmed = true;
    }
  }

  async #runningSettled(): Promise<void> {
    await Promise.allSettled([...this.held.running]);
  }
}

class MysqlTransactionImpl extends MysqlHeldQueryable implements SqlTransaction {
  async commit(): Promise<void> {
    await this.endUnderLock(true, () => this.client.commit());
  }

  async rollback(): Promise<void> {
    await this.endUnderLock(false, () => this.client.rollback());
  }

  async savepoint(name: string): Promise<SqlTransaction> {
    await this.underLock(() => this.client.query(`SAVEPOINT ${name}`));
    return new MysqlSavepointImpl(this.client, this.held, this.streams, name);
  }
}

class MysqlSavepointImpl extends MysqlHeldQueryable implements SqlTransaction {
  constructor(
    client: PoolConnection,
    held: HeldState,
    streams: boolean,
    private readonly name: string,
  ) {
    super(client, held, streams);
  }

  async commit(): Promise<void> {
    await this.endUnderLock(true, () => this.client.query(`RELEASE SAVEPOINT ${this.name}`));
  }

  async rollback(): Promise<void> {
    await this.endUnderLock(false, () => this.client.query(`ROLLBACK TO SAVEPOINT ${this.name}`));
  }

  async savepoint(name: string): Promise<SqlTransaction> {
    await this.underLock(() => this.client.query(`SAVEPOINT ${name}`));
    return new MysqlSavepointImpl(this.client, this.held, this.streams, name);
  }
}

/** How many clients the driver has handed out and not had back, a held connection or one lent to a single statement, so `close()` can wait until every one is back. */
class ClientsInUse {
  #count = 0;
  #idle: (() => void)[] = [];

  acquired(): void {
    this.#count += 1;
  }

  released(): void {
    this.#count -= 1;
    if (this.#count === 0) for (const resolve of this.#idle.splice(0)) resolve();
  }

  none(): Promise<void> {
    return this.#count === 0
      ? Promise.resolve()
      : new Promise((resolve) => this.#idle.push(resolve));
  }
}

/** The pool reports a connection it failed to open on its `'error'` event, and again as the cause of a `getConnection` that times out; the driver reports it there. */
function ignoreConnectionFailure(): void {}

/**
 * The statements waiting for a connection from the pool. The pool keeps retrying a connection it cannot open, with a growing pause between attempts, and fails a waiting `getConnection` only when `connectionTimeoutMillis` ends; the package reports each failure to its `logger.error` as it happens, together with every failed statement. `pg.Pool` instead rejects a pending connect whose connection fails, at once. So the driver fails the waiting statements at once with a failure no retry can get past. It keeps no failure: a later statement waits for the pool's next attempt.
 */
class WaitingForConnection {
  readonly #fail = new Set<(error: unknown) => void>();

  async race(getting: Promise<PoolConnection>): Promise<PoolConnection> {
    let fail: (error: unknown) => void = () => {};
    const failed = new Promise<never>((_, reject) => {
      fail = reject;
    });
    this.#fail.add(fail);
    try {
      return await Promise.race([getting, failed]);
    } finally {
      this.#fail.delete(fail);
    }
  }

  /** Reacts to an error the package reports: only a failure to connect, which the package marks fatal, that no retry can get past. A statement can fail with the same error number, such as 1524 for a missing authentication plugin, but not fatally. */
  reported(error: unknown): void {
    if (!isFatal(error) || !connectingCannotSucceed(error)) return;
    for (const fail of this.#fail) fail(error);
    this.#fail.clear();
  }
}

/** Gives a connection the pool hands over after its statement stopped waiting back to the pool. */
function releaseLate(getting: Promise<PoolConnection>): void {
  getting.then((late) => late.release(), ignoreConnectionFailure).catch(ignoreConnectionFailure);
}

type DriverState =
  | { readonly kind: 'unbound' }
  | { readonly kind: 'connected'; readonly pool: Pool; readonly waiting: WaitingForConnection }
  | { readonly kind: 'closed' };

/**
 * The MySQL runtime driver: a `mariadb` pool. Every statement takes one round trip over the text protocol, the package writing its values into it. A query reads its whole result before the first row unless `stream` is set. The pool runs the session setup once on each physical connection, and the driver then sets the target's session settings on it; a connection goes back to the pool after each statement as it is; a broken connection is destroyed. `close()` waits for every connection and stream it has handed out before it ends the pool.
 */
export class MysqlDriver<TargetId extends string = 'mysql'>
  extends MysqlQueryable
  implements MysqlRuntimeDriver<TargetId>
{
  readonly familyId = 'sql' as const;
  readonly targetId: TargetId;
  readonly capabilities = mysqlDriverCapabilities;
  protected readonly holdsClient = false;

  #state: DriverState = { kind: 'unbound' };
  readonly #inUse = new ClientsInUse();
  #canceller: Canceller | undefined;
  protected readonly cancelStatement: CancelStatement = (threadId) =>
    this.#canceller?.cancel(threadId) ?? Promise.resolve('unsent');
  readonly #options: MysqlDriverCreateOptions;
  readonly #sessionSettings: SessionSettingsGuard;

  constructor(options: MysqlDriverCreateOptions, targetId: TargetId, server: MysqlServer) {
    super(options.stream ?? false, server);
    this.targetId = targetId;
    this.#options = options;
    this.#sessionSettings = new SessionSettingsGuard(options.sessionSettings ?? {});
  }

  get state(): SqlDriverState {
    return this.#state.kind;
  }

  async connect(binding: MysqlBinding): Promise<void> {
    if (this.#state.kind === 'connected') {
      throw errorRuntime(
        'DRIVER.ALREADY_CONNECTED',
        `${this.displayName} driver already connected`,
        {
          fix: 'Call close() before connecting again.',
        },
      );
    }
    const waiting = new WaitingForConnection();
    const pool = createPool({
      ...mysqlPoolOptions(binding.url, this.displayName, this.#options.poolOptions),
      logger: { error: (error) => waiting.reported(error) },
    });
    if (pool instanceof EventEmitter) pool.on('error', ignoreConnectionFailure);
    this.#state = { kind: 'connected', pool, waiting };
    this.#canceller = new Canceller(
      binding.url,
      mysqlPoolIdleTimeoutMillis(this.#options.poolOptions),
      this.displayName,
    );
  }

  async acquireConnection(): Promise<SqlConnection> {
    const client = await this.acquireClient();
    return new MysqlConnectionImpl(
      client,
      this.streams,
      this.cancelStatement,
      () => this.#inUse.released(),
      this.server,
    );
  }

  async close(): Promise<void> {
    if (this.#state.kind !== 'connected') return;
    const { pool } = this.#state;
    this.#state = { kind: 'closed' };
    await this.#inUse.none();
    await this.#canceller?.close();
    this.#canceller = undefined;
    await pool.end();
  }

  protected async acquireClient(): Promise<PoolConnection> {
    if (this.#state.kind !== 'connected') {
      throw notConnected(
        this.#state.kind === 'closed'
          ? `${this.displayName} driver is closed`
          : `${this.displayName} driver not connected`,
      );
    }
    const { pool, waiting } = this.#state;
    this.#inUse.acquired();
    const getting = pool.getConnection();
    let client: PoolConnection;
    try {
      client = await waiting.race(getting);
    } catch (error) {
      releaseLate(getting);
      this.#inUse.released();
      throw normalizeMysqlError(error, this.server);
    }
    try {
      await this.#sessionSettings.ensure(client);
    } catch (error) {
      client.destroy();
      this.#inUse.released();
      throw normalizeMysqlError(error, this.server);
    }
    return client;
  }

  /**
   * Destroys a client in two cases only: after an error the `mariadb` package marks fatal, and when the server did not answer a cancel (`cancelUnconfirmed`), after the rest of the cancelled statement's rows has been read. The package marks an error fatal when the connection's socket is gone or can no longer be trusted, and it has then already set the connection closed and failed every command on it (`fatalError` in its `connection.js`), so no command is receiving and its `destroy()` sends no `KILL`. When a caller stops a statement early and the server confirms the cancel, the client is kept (`RowStream.stopForReader`).
   */
  protected async releaseClient(client: PoolConnection, { destroy }: Outcome): Promise<void> {
    try {
      if (destroy) client.destroy();
      else await client.release();
    } finally {
      this.#inUse.released();
    }
  }
}
