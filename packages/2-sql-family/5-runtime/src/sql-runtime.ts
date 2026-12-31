import type { Contract } from '@internal/contract/types';
import {
  type ActivityContextFields,
  type ActivityParent,
  AsyncIterableResult,
  type ClientActivityEnd,
  type ClientActivityKind,
  type ClientActivityRun,
  checkAborted,
  checkMiddlewareCompatibility,
  createContextBeneath,
  executeStatement,
  type QueryPlan,
  RuntimeCore,
  type RuntimeExecuteOptions,
  type RuntimeLog,
  type RuntimeMode,
  runtimeError,
  type StartActivity,
  type StatementActivityRun,
  StatementRows,
  type StatementSteps,
  startClientActivity,
  startTransactionActivity,
  type TransactionActivityRun,
} from '@internal/framework-components/runtime';
import type { SqlStorage } from '@internal/sql-contract/types';
import { SqlConnectionError } from '@internal/sql-errors';
import type {
  Adapter,
  AnyQueryAst,
  ContractCodecRegistry,
  ContractSignatureReadResult,
  LoweredStatement,
  SqlCodecCallContext,
  SqlConnection,
  SqlDriver,
  SqlExecuteRequest,
  SqlQueryable,
  SqlStatementStats,
  SqlTransaction,
  SqlTransactionOptions,
} from '@internal/sql-relational-core/ast';
import { collectOrderedParamRefs } from '@internal/sql-relational-core/ast';
import type { CodecTypesBase } from '@internal/sql-relational-core/expression';
import {
  collectTableSources,
  type PreparedExecuteRequest,
  sharedGetter,
} from '@internal/sql-relational-core/family-wiring';
import {
  createSqlParamRefMutator,
  type SqlParamRefMutator,
  type SqlRuntimeParamRefMutator,
} from '@internal/sql-relational-core/middleware';
import type { SqlExecutionPlan, SqlQueryPlan } from '@internal/sql-relational-core/plan';
import type { CodecDescriptorRegistry } from '@internal/sql-relational-core/query-lane-context';
import type { RuntimeScope, SqlOrmPlan } from '@internal/sql-relational-core/types';
import { invariant } from '@internal/utils/assertions';
import { blindCast, castAs } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import {
  isStructuredError,
  type StructuredError,
  structuredError,
} from '@internal/utils/structured-error';
import {
  type ActivityExecuteOptions,
  type ActivityHandle,
  type ActivitySource,
  type ActivitySourceTarget,
  activitySource,
  type BoundPreparedStatement,
  type HashablePlan,
  planContentHashOn,
  startActivityOn,
} from './activity-handle';
import {
  awaitRowValues,
  buildDecodeContext,
  type DecodeContext,
  type ListDecoder,
  type RowDecoder,
  recordDecoder,
  recordOf,
  sqlNativeArrayListDecoder,
  valuesDecoder,
} from './codecs/decoding';
import { deriveParamMetadata, encodeParams, encodeParamsWithMetadata } from './codecs/encoding';
import { validateCodecRegistryCompleteness } from './codecs/validation';
import { runtimeLog } from './console-log';
import { computeSqlContentHash } from './content-hash';
import { computeSqlFingerprint } from './fingerprint';
import { InFlightOperations } from './in-flight-operations';
import { InterruptionSignal } from './interruption-signal';
import { lowerSqlPlan } from './lower-sql-plan';
import { runBeforeCompileChain } from './middleware/before-compile-chain';
import type { SqlMiddleware, SqlMiddlewareContext } from './middleware/sql-middleware';
import { buildBindSiteParams } from './prepared/bind-site-params';
import { encodePreparedParams, resolvePreparedSlotValues } from './prepared/encode-prepared';
import { assertListParametersAvailable } from './prepared/list-parameters';
import {
  type PreparedStatementExecuteTarget,
  preparedStatementExecute,
  runPreparedExecute,
} from './prepared/prepared-execute';
import {
  type PreparedStatementQueryTarget,
  preparedStatementQuery,
  runPreparedQuery,
} from './prepared/prepared-query';
import {
  type LoweredPreparedStatement,
  PreparedExecutionImpl,
  PreparedStatementImpl,
} from './prepared/prepared-statement';
import type {
  Declaration,
  ParamsFromDeclaration,
  PrepareCallback,
  PreparedExecution,
  PreparedFor,
  PreparedStatement,
} from './prepared/types';
import { RowsOnFirstRead, TransactionRows } from './rows-on-first-read';
import type {
  RuntimeFamilyAdapter,
  RuntimeTelemetryEvent,
  TelemetryOutcome,
  VerifyContractSignatureOption,
} from './runtime-spi';
import {
  type OpenTransaction,
  OuterTransaction,
  savepointOptionsUnsupportedError,
  TransactionQueryable,
  type TransactionRuntime,
  transactionClosedError,
} from './runtime-transaction';
import type { ExecutionContext } from './sql-context';
import { SqlFamilyAdapter } from './sql-family-adapter';
import { warnOfCapabilitiesNotProvided } from './stack-capabilities';
import { type PlaceOnDatabase, StatementParent } from './statement-parent';
import { validateTransactionTimeout } from './transaction-deadline';
import {
  createTransactionStart,
  settlementOf,
  type TransactionStartTarget,
  transactionStart,
  wasRefusedBeforeBegin,
} from './transaction-state';
import { nowhere, TransactionsOnConnection } from './transactions-on-connection';
import { type TrackedStatement, UnansweredStatements } from './unanswered-statements';

export type Log = RuntimeLog;

/**
 * When `close()` starts refusing new runtime-scope work. `'when-idle'` (the default) waits until the runtime has been idle for one turn of the event loop, so work that keeps it busy from the close onward is admitted; use it for an owner with one caller, such as a per-request connection. `'at-once'` refuses from the call of `close()`; use it for an owner that many callers share. Both wait for work already in flight, and an activity already open when `close()` is called, such as an ORM call, finishes its work: its statements, its transaction and the activities started beneath it are admitted until it ends.
 */
export type CloseRefusal = 'when-idle' | 'at-once';

export interface RuntimeExecutionOptions {
  readonly verifyContractSignature?: VerifyContractSignatureOption;
  readonly middleware?: readonly SqlMiddleware[];
  readonly mode?: RuntimeMode;
  readonly log?: Log;
}

export interface RuntimeOptions<TContract extends Contract<SqlStorage> = Contract<SqlStorage>>
  extends RuntimeExecutionOptions {
  readonly context: ExecutionContext<TContract>;
  readonly adapter: Adapter<AnyQueryAst, Contract<SqlStorage>, LoweredStatement>;
  readonly driver: SqlDriver<unknown>;
  readonly closeRefusal?: CloseRefusal | undefined;
  /** Whether this runtime reports, when it is created, the connection capabilities the contract requires that its adapter and driver do not provide; `true` by default. Only a client that creates a runtime for each connection passes `false`, for every runtime after its first, so the client reports them once. */
  readonly reportsCapabilitiesNotProvided?: boolean | undefined;
  /** Whether `close()` closes the driver; `true` by default. Pass `false` for a runtime that shares a driver its owner closes: its `close()` refuses new work and waits for work in flight, and leaves the driver open. */
  readonly ownsDriver?: boolean | undefined;
}

/**
 * A runtime as code that does not own it sees it, such as what a client's `runtime()` returns: it runs statements and opens connections, and has none of the owner's lifecycle. The client that created the runtime closes it.
 */
export interface ClientRuntime extends RuntimeQueryable {
  connection(): Promise<RuntimeConnection>;
}

/**
 * SQL-family runtime interface, as its owner sees it. Named `Runtime` (not `SqlRuntime`) by deliberate exception
 * to avoid a repo-wide rename; see ADR 230 (runtime target layer) for the recorded decision.
 */
export interface Runtime extends ClientRuntime {
  telemetry(): RuntimeTelemetryEvent | null;
  /**
   * Waits until the runtime has been idle for one turn of the event loop, with no database work in flight and none started since, then closes the driver, unless the runtime was built with `ownsDriver: false`. Runtime-scope work that starts after that, opening a connection included, is refused with `DRIVER.NOT_CONNECTED`. Work on a held connection or transaction is never refused. A statement in flight and a transaction from its start until its commit or rollback settles are work `close()` waits for; a connection held between statements is not, and the driver's close waits for its release. Every call returns the same promise.
   */
  close(): Promise<void>;

  /**
   * Build a reusable {@link PreparedStatement}. Throws
   * `RUNTIME.PREPARE_UNUSED_PARAM` if any declared name is unreferenced
   * by the callback's plan.
   */
  prepare<D extends Declaration<CT>, Row, CT extends CodecTypesBase = CodecTypesBase>(
    declaration: D,
    callback: PrepareCallback<D, Row>,
  ): Promise<PreparedFor<ParamsFromDeclaration<D, CT>, Row>>;
}

export interface RuntimeTransactionOptions extends SqlTransactionOptions {
  readonly timeout?: number | null | undefined;
}

export interface RuntimeConnection extends RuntimeQueryable {
  /**
   * Begins a transaction on this connection. It first waits until the database has answered the statements that were sent on the connection before. Await each of them yourself: one that a slow middleware hook or codec still keeps from the database is not waited for. It may run inside the transaction, and `rollback()` then undoes it although it was reported as done. The same goes for one that you send on the connection before the transaction has ended. With `cursor` on PostgreSQL, or `stream` on MySQL and MariaDB, it also waits until every query on the connection that is still being read has been read to its end or stopped. If nobody reads or stops such a query, it waits until the connection is released or destroyed. `timeout` doesn't include that wait: it starts once the transaction has begun. End the transaction with `commit()` or `rollback()` before you release the connection.
   */
  transaction(options?: RuntimeTransactionOptions): Promise<RuntimeTransaction>;
  /**
   * Returns the connection to the pool for reuse. Commit or roll back its transaction first: while `transaction()` is pending or its transaction is open, `release()` gives the connection up instead: Prisma doesn't use it again. It resolves without an error. On a PostgreSQL client that has only one connection, because it was given a single `pg.Client` or is a serverless connection, that makes the client unusable. If `transaction()`, `commit()` or `rollback()` failed, or the connection is otherwise suspect, call `destroy(reason)` instead.
   */
  release(): Promise<void>;
  /**
   * Evicts the connection so it is never reused. Call this when the connection may be in an indeterminate state (e.g. a failed rollback leaving an open transaction, or a broken socket).
   *
   * If teardown fails the error is propagated and the connection remains retryable, so the caller can decide whether to swallow the failure or retry cleanup. Calling destroy() or release() more than once after a successful teardown is caller error.
   *
   * `reason` is advisory context only. It may be surfaced to driver-level observability hooks (e.g. pg-pool's `'release'` event) but does not influence eviction behavior and is not rethrown.
   */
  destroy(reason?: unknown): Promise<void>;
}

/**
 * A transaction on a runtime connection, or a savepoint that `transaction()` opens on one. Once `commit()` or `rollback()` is called, or the transaction it is in closes, it refuses statements, including one started earlier that has not reached the driver yet.
 */
export interface RuntimeTransaction extends RuntimeQueryable {
  readonly signal: AbortSignal;
  commit(): Promise<void>;
  rollback(): Promise<void>;
  transaction(): Promise<RuntimeTransaction>;
}

export interface RuntimeQueryable extends RuntimeScope {}

export interface TransactionContext extends RuntimeQueryable {
  readonly invalidated: boolean;
  transaction<R>(fn: (tx: TransactionContext) => PromiseLike<R>): Promise<R>;
}

export type { RuntimeTelemetryEvent, TelemetryOutcome, VerifyContractSignatureOption };

interface PendingTelemetryData {
  readonly lane: string;
  readonly target: string;
  readonly sql: string;
  readonly outcome: TelemetryOutcome;
  readonly durationMs: number | undefined;
}

type SqlStatementActivityRun = StatementActivityRun<
  SqlExecutionPlan,
  SqlParamRefMutator,
  SqlMiddlewareContext
>;

/** A query ready for the driver. */
interface BoundQuery {
  readonly exec: SqlExecutionPlan;
  readonly request: SqlExecuteRequest;
  readonly decodeContext: DecodeContext;
}

/**
 * The route a client activity's statements and transaction take to the database. A subclass whose statements run on its own sessions, such as role sessions, builds one and starts activities on it with `ea_startActivityOnRoute`.
 */
export interface ActivityRoute {
  readonly scope: NonNullable<RuntimeExecuteOptions['scope']>;
  /** The parent of an activity started on the route itself. */
  parent(): ActivityParent | undefined;
  query<Row>(plan: SqlOrmPlan<Row>, options: ActivityExecuteOptions): AsyncIterableResult<Row>;
  execute(
    plan: SqlExecutionPlan<unknown> | SqlQueryPlan<unknown>,
    options: ActivityExecuteOptions,
  ): Promise<SqlStatementStats>;
  preparedQuery<Params, Row>(
    statement: PreparedStatementImpl<Params, Row>,
    params: Params,
    options: ActivityExecuteOptions,
  ): AsyncIterableResult<Row>;
  preparedExecute<Params>(
    statement: PreparedExecutionImpl<Params>,
    params: Params,
    options: ActivityExecuteOptions,
  ): Promise<SqlStatementStats>;
  readonly transaction: <R>(
    parent: ActivityParent,
    fn: (tx: TransactionContext) => PromiseLike<R>,
    options?: RuntimeTransactionOptions,
  ) => Promise<R>;
  /** Whether an open activity on the route is runtime work that `close()` waits for. */
  readonly runtimeWork: boolean;
}

function isExecutionPlan(plan: SqlExecutionPlan | SqlQueryPlan): plan is SqlExecutionPlan {
  return 'sql' in plan;
}

function isBoundPreparedStatement(subject: HashablePlan): subject is BoundPreparedStatement {
  return 'statement' in subject;
}

function isLoweredPreparedStatement(
  statement: BoundPreparedStatement['statement'],
): statement is BoundPreparedStatement['statement'] & LoweredPreparedStatement {
  return statement instanceof PreparedStatementImpl || statement instanceof PreparedExecutionImpl;
}

// Taken when the module loads, so close() still settles when a test installs fake timers later.
const scheduleTimer = globalThis.setTimeout;

function runtimeClosedError(): StructuredError {
  return structuredError('DRIVER.NOT_CONNECTED', 'Runtime is closed', {
    why: 'close() was called on this runtime, or on the client or connection that owns it. An await using scope calls close() when it ends.',
    fix: 'Await every query, transaction and prepared statement before close(). The usual cause is a query returned without await from an await using scope.',
  });
}

const END_BEFORE_RELEASE =
  'Await transaction(), and commit or roll back the transaction, before you release the connection.';

function releasedInTransactionError(cause?: unknown): StructuredError {
  return structuredError(
    'DRIVER.NOT_CONNECTED',
    'The connection was given up before its transaction ended',
    {
      why: 'release() or destroy() was called on the connection while transaction() was pending or its transaction was open, so Prisma does not use the connection again.',
      fix: END_BEFORE_RELEASE,
      nextActions: [{ kind: 'edit-file', label: END_BEFORE_RELEASE }],
      ...ifDefined('cause', cause),
    },
  );
}

/** An operation in the runtime, from its call on. */
interface OperationRecord {
  /** Tracks whether the database has answered the statement. Absent for work that no transaction or savepoint waits for. */
  readonly statement: TrackedStatement | undefined;
  /** Set when the statement starts. Absent without a middleware that is told how a statement was finalized. */
  parent?: StatementParent;
  /** Ends the operation, and records it as answered. */
  readonly end: () => void;
}

/** Calls `onAnswer` as soon as the driver answers, before a middleware sees the first row. */
function onFirstAnswer<Row>(rows: AsyncIterable<Row>, onAnswer: () => void): AsyncIterable<Row> {
  return {
    [Symbol.asyncIterator]() {
      const iterator = rows[Symbol.asyncIterator]();
      let answered = false;
      return {
        next: () => {
          if (answered) return iterator.next();
          answered = true;
          return iterator.next().finally(onAnswer);
        },
        return: async () => {
          await iterator.return?.();
          return { done: true, value: undefined };
        },
      };
    },
  };
}

/**
 * Abstract family-layer base for SQL runtimes. Subclass to build a target runtime
 * (e.g. `PostgresRuntimeImpl`); app code should consume the `Runtime` interface returned
 * by the target factories, never this class directly.
 */
export abstract class SqlRuntimeBase<TContract extends Contract<SqlStorage> = Contract<SqlStorage>>
  extends RuntimeCore<SqlQueryPlan, SqlExecutionPlan, SqlMiddleware>
  implements Runtime
{
  private readonly contract: TContract;
  private readonly adapter: Adapter<AnyQueryAst, Contract<SqlStorage>, LoweredStatement>;
  private readonly driver: SqlDriver<unknown>;
  private readonly familyAdapter: RuntimeFamilyAdapter<Contract<SqlStorage>>;
  private readonly contractCodecs: ContractCodecRegistry;
  private readonly codecDescriptors: CodecDescriptorRegistry;
  private readonly sqlCtx: ActivityContextFields<SqlMiddlewareContext>;
  private readonly verifyContractSignatureOption: VerifyContractSignatureOption;
  // Memoises the first verifyContractSignature() call so concurrent first calls share one read and one log line; a read that fails counts as that call and is not retried, except that a connection error clears it so the next call reads again. `null` until the first call; pre-resolved when `verifyContractSignatureOption === false`.
  private verifyContractSignaturePromise: Promise<void> | null;
  private closePromise: Promise<void> | null;
  private readonly ownsDriver: boolean;
  private readonly closeRefusal: CloseRefusal;
  readonly #inFlight = new InFlightOperations();
  // Transactions from their start until their commit or rollback settles. close() waits for them once it refuses, but an open transaction alone does not keep a 'when-idle' close from starting to refuse.
  readonly #openTransactionWork = new InFlightOperations();
  // For each connection, what to do when it is given up: end the open-transaction record of the transaction most recently begun on it, and send the statements which that transaction holds back.
  readonly #transactionWorkOn = new WeakMap<SqlQueryable, () => void | Promise<void>>();
  #openActivityHandles = 0;
  #refusing = false;
  readonly #preparedStatementHandles = new WeakMap<object, unknown>();
  readonly #canRefuseStart: boolean;
  // Decided once when the runtime is created: a transaction keeps its finished statements to finalize them only when some middleware implements activityFinalized.
  readonly #holdFinishedChildren: boolean;
  // Each open transaction, keyed by its connection until its commit() or rollback() is called. The entry is always deleted then, because one left behind keeps the transaction in memory. A statement sent on the connection is the transaction's child, as one sent on a TransactionQueryable is. The statement looks its transaction up when it starts and checks it again just before it reaches the driver, so it is refused if the transaction closed in between.
  readonly #transactions = new WeakMap<SqlQueryable, OpenTransaction>();
  readonly #startingTransactions = new WeakMap<SqlConnection, InterruptionSignal>();
  // The statements sent on each held connection outside a transaction that the database has not answered. A transaction that begins there waits for those sent before it, as {@link UnansweredStatements.prepareForTransaction} says.
  readonly #unansweredOnConnection = new WeakMap<SqlQueryable, UnansweredStatements>();
  // For each held connection on which a transaction was begun, those that may be open on the database.
  readonly #transactionsOnDatabase = new WeakMap<SqlQueryable, TransactionsOnConnection>();
  readonly #transactionRuntime: TransactionRuntime = {
    route: (driverTx, transaction) =>
      this.queryableRoute(
        new TransactionQueryable(driverTx, transaction),
        'transaction',
        () => transaction.activity,
        { transaction: savepointOn(transaction), runtimeWork: false },
      ),
    startActivity: (route, activity) => this.ea_startActivityOnRoute(route, activity, undefined),
    planContentHash: (plan, parent) => this.ea_planContentHashFor(plan, 'transaction', parent),
    startTransactionActivity: (parent) =>
      startTransactionActivity<SqlMiddlewareContext>({
        middleware: this.middleware,
        context: { ...this.sqlCtx, scope: 'transaction' },
        parent,
        holdFinishedChildren: this.#holdFinishedChildren,
      }),
    trackInFlight: (operation) => this.#inFlight.track(operation),
    register: (connection, transaction) => {
      this.#transactions.set(connection, transaction);
    },
    unregister: (connection, transaction) => {
      if (this.#transactions.get(connection) === transaction) this.#transactions.delete(connection);
    },
    onConnectionReleased: (connection, teardown) => {
      this.#transactionWorkOn.set(connection, teardown);
    },
  };
  private codecRegistryValidated: boolean;
  private _pendingTelemetry: PendingTelemetryData | null;
  private _telemetryCache: RuntimeTelemetryEvent | null;

  constructor(options: RuntimeOptions<TContract>) {
    const {
      context,
      adapter,
      driver,
      verifyContractSignature,
      middleware,
      mode,
      log,
      closeRefusal,
      ownsDriver,
      reportsCapabilitiesNotProvided,
    } = options;

    if (middleware) {
      for (const mw of middleware) {
        checkMiddlewareCompatibility(mw, 'sql', context.contract.target);
      }
    }

    const sqlCtx: ActivityContextFields<SqlMiddlewareContext> = {
      contract: context.contract,
      mode: mode ?? 'strict',
      now: () => Date.now(),
      log: runtimeLog(log),
      // ctx is only invoked by operation-specific middleware runner with execs this runtime lowered; the framework parameter type is the cross-family base.
      contentHash: (exec) =>
        computeSqlContentHash(
          blindCast<
            SqlExecutionPlan,
            'SQL operation middleware receives lowered SQL execution plans'
          >(exec),
        ),
      scope: 'runtime',
    };

    super({ middleware: middleware ?? [], ctx: sqlCtx });
    if (reportsCapabilitiesNotProvided !== false) {
      warnOfCapabilitiesNotProvided(
        context.contract,
        { adapter: adapter.profile, driver },
        { log: sqlCtx.log, ...ifDefined('verifyContractSignature', verifyContractSignature) },
      );
    }
    this.#canRefuseStart = this.middleware.some((mw) => mw.activityStarted !== undefined);
    this.#holdFinishedChildren = this.middleware.some((mw) => mw.activityFinalized !== undefined);

    this.contract = context.contract;
    this.adapter = adapter;
    this.driver = driver;
    this.familyAdapter = new SqlFamilyAdapter(context.contract, adapter.profile);
    this.contractCodecs = context.contractCodecs;
    this.codecDescriptors = context.codecDescriptors;
    this.sqlCtx = sqlCtx;
    this.verifyContractSignatureOption = verifyContractSignature ?? 'onFirstUse';
    this.closeRefusal = closeRefusal ?? 'when-idle';
    this.codecRegistryValidated = false;
    this.verifyContractSignaturePromise =
      this.verifyContractSignatureOption === false ? Promise.resolve() : null;
    this.closePromise = null;
    this.ownsDriver = ownsDriver ?? true;
    this._pendingTelemetry = null;
    this._telemetryCache = null;
  }

  /**
   * Lower a `SqlQueryPlan` (AST + meta) into a `SqlExecutionPlan`
   * with encoded parameters ready for the driver.
   *
   * Implementation note: SQL splits lower-then-encode across
   * {@link lowerToDraft} + {@link encodeDraftParams} so the selected
   * operation's middleware chain can run between them:
   * {@link prepareOperation} runs the statement's `beforeEncode` chain
   * between them (cipherstash bulk-encrypt, for example, mutates pre-encode
   * `ParamRef.value` slots). This protected hook composes the two back into
   * the cross-family `lower()` shape `RuntimeCore` expects. The production
   * operation methods use the matching split form before driver execution.
   *
   * `ctx: SqlCodecCallContext` is forwarded to `encodeParams` so
   * per-query cancellation reaches every codec body during parameter
   * encoding. SQL params do not populate `ctx.column` — encode-side
   * column metadata is the middleware's domain.
   */
  protected override async lower(
    plan: SqlQueryPlan,
    ctx: SqlCodecCallContext,
  ): Promise<SqlExecutionPlan> {
    const draft = this.lowerToDraft(plan);
    return await this.encodeDraftParams(draft, ctx);
  }

  /**
   * AST → pre-encode draft for the selected `query()` or `execute()` operation.
   * The returned plan has `sql` rendered and `params` populated with the
   * user-domain values the lowering site collected from `ParamRef` nodes. No
   * codec encode has happened yet; consumers can mutate `params` via the
   * `SqlParamRefMutator` before {@link encodeDraftParams} runs.
   */
  private lowerToDraft(plan: SqlQueryPlan): SqlExecutionPlan {
    return lowerSqlPlan(this.adapter, this.contract, plan);
  }

  /**
   * Encode a draft plan's params for the selected `query()` or `execute()`
   * operation through the per-column codecs and freeze the result into the
   * final `SqlExecutionPlan` the driver sees. Errors surface as
   * `RUNTIME.ENCODE_FAILED` envelopes from {@link encodeParams}.
   */
  private async encodeDraftParams(
    draft: SqlExecutionPlan,
    ctx: SqlCodecCallContext,
  ): Promise<SqlExecutionPlan> {
    return Object.freeze({
      ...draft,
      params: await encodeParams(draft, ctx, this.contractCodecs),
    });
  }

  /** Default query invocation required by the abstract `RuntimeCore` contract. */
  // v8 ignore next 6
  protected override runDriver(exec: SqlExecutionPlan): AsyncIterable<Record<string, unknown>> {
    return this.driver.query<Record<string, unknown>>({
      sql: exec.sql,
      params: exec.params,
    });
  }

  protected override runExecute(exec: SqlExecutionPlan): Promise<SqlStatementStats> {
    return this.driver.execute({ sql: exec.sql, params: exec.params });
  }

  /**
   * Runs the registered middleware `beforeCompile` chain over the plan's draft (AST + meta). Returns the original plan unchanged when no middleware rewrote the AST; otherwise returns a new plan carrying the rewritten AST and meta. The lowering adapter and the encoder both walk the rewritten AST directly.
   */
  private async compilePlan(
    plan: SqlQueryPlan,
    middlewareCtx: SqlMiddlewareContext,
  ): Promise<SqlQueryPlan> {
    const rewrittenDraft = await runBeforeCompileChain(
      this.middleware,
      { ast: plan.ast, meta: plan.meta },
      middlewareCtx,
    );
    return rewrittenDraft.ast === plan.ast
      ? plan
      : { ...plan, ast: rewrittenDraft.ast, meta: rewrittenDraft.meta };
  }

  override query<Row>(
    plan: (SqlExecutionPlan<unknown> | SqlQueryPlan<unknown>) & { readonly _row?: Row },
    options?: RuntimeExecuteOptions,
  ): AsyncIterableResult<Row> {
    return this.ea_queryAgainstQueryable<Row>(plan, this.driver, options);
  }

  override execute(
    plan: SqlExecutionPlan<unknown> | SqlQueryPlan<unknown>,
    options?: RuntimeExecuteOptions,
  ): Promise<SqlStatementStats> {
    return this.ea_executeStatisticsAgainstQueryable(plan, this.driver, options);
  }

  [preparedStatementQuery]<Params, Row>(
    ps: PreparedStatement<Params, Row>,
    params: Params,
    options?: RuntimeExecuteOptions,
  ): AsyncIterableResult<Row> {
    return this.ea_runPreparedQueryAgainstQueryable<Params, Row>(
      blindCast<
        PreparedStatementImpl<Params, Row>,
        'prepared statements are created by this runtime implementation'
      >(ps),
      params,
      this.driver,
      options,
    );
  }

  [preparedStatementExecute]<Params>(
    ps: PreparedExecution<Params>,
    params: Params,
    options?: RuntimeExecuteOptions,
  ): Promise<SqlStatementStats> {
    return this.ea_runPreparedExecuteAgainstQueryable<Params>(
      blindCast<
        PreparedExecutionImpl<Params>,
        'prepared statements are created by this runtime implementation'
      >(ps),
      params,
      this.driver,
      options,
    );
  }

  #runtimeRoute: ActivityRoute | undefined;

  readonly [activitySource]: ActivitySource = {
    startActivity: <K extends ClientActivityKind>(
      activity: StartActivity<K>,
    ): Promise<ActivityHandle<K>> => {
      this.#runtimeRoute ??= this.queryableRoute(this.driver, 'runtime', () => undefined, {
        transaction: (parent, fn, options) => withTransaction(this, fn, options, parent),
        runtimeWork: true,
      });
      return this.ea_startActivityOnRoute(this.#runtimeRoute, activity, undefined);
    },
    planContentHash: (plan: HashablePlan): Promise<string> =>
      this.ea_planContentHashFor(plan, 'runtime', undefined),
  };

  /**
   * Starts a client activity whose statements and transaction run on `route`, beneath `parent` or, without one, beneath `route.parent()`.
   */
  protected ea_startActivityOnRoute<K extends ClientActivityKind>(
    route: ActivityRoute,
    activity: StartActivity<K>,
    parent: ActivityParent | undefined,
  ): Promise<ActivityHandle<K>> {
    let endWork: () => void = noWork;
    let started: Promise<ClientActivityRun<K, SqlMiddlewareContext>>;
    try {
      endWork = route.runtimeWork ? this.beginActivityWork(parent) : noWork;
      started = startClientActivity<K, SqlMiddlewareContext>(activity, {
        middleware: this.middleware,
        context: route.scope === 'runtime' ? this.sqlCtx : { ...this.sqlCtx, scope: route.scope },
        parent: parent ?? route.parent(),
        holdFinishedChildren: this.#holdFinishedChildren,
      });
    } catch (error) {
      endWork();
      return Promise.reject(error);
    }
    return started.then(
      (run) => this.activityHandle(run, route, endWork),
      (error: unknown) => {
        endWork();
        throw error;
      },
    );
  }

  /** The content hash of the statement `plan` would send on a queryable of `scope` beneath `parent`. */
  protected async ea_planContentHashFor(
    plan: HashablePlan,
    scope: ActivityRoute['scope'],
    parent: ActivityParent | undefined,
  ): Promise<string> {
    this.ensureCodecRegistryValidated();
    if (isBoundPreparedStatement(plan)) {
      const { statement, params } = plan;
      invariant(
        isLoweredPreparedStatement(statement),
        'The prepared statement was not prepared by a SQL runtime',
      );
      return computeSqlContentHash({
        sql: statement.sql,
        ast: statement.ast,
        meta: statement.meta,
        params: await encodePreparedParams(statement, params, {}, this.contractCodecs),
      });
    }
    if (isExecutionPlan(plan)) {
      return computeSqlContentHash(
        Object.freeze({ ...plan, params: await encodeParams(plan, {}, this.contractCodecs) }),
      );
    }
    const compiled = await this.compilePlan(
      plan,
      createContextBeneath<SqlMiddlewareContext>({ ...this.sqlCtx, scope }, parent),
    );
    return computeSqlContentHash(await this.encodeDraftParams(this.lowerToDraft(compiled), {}));
  }

  /** An activity route whose statements run on `queryable`. */
  private queryableRoute(
    queryable: SqlQueryable,
    scope: ActivityRoute['scope'],
    parent: () => ActivityParent | undefined,
    options: Pick<ActivityRoute, 'transaction' | 'runtimeWork'>,
  ): ActivityRoute {
    return {
      scope,
      parent,
      ...options,
      query: <Row>(plan: SqlOrmPlan<Row>, executeOptions: ActivityExecuteOptions) =>
        this.ea_queryAgainstQueryable<Row>(plan, queryable, { ...executeOptions, scope }),
      execute: (plan, executeOptions) =>
        this.ea_executeStatisticsAgainstQueryable(plan, queryable, { ...executeOptions, scope }),
      preparedQuery: <Params, Row>(
        statement: PreparedStatementImpl<Params, Row>,
        params: Params,
        executeOptions: ActivityExecuteOptions,
      ) =>
        this.ea_runPreparedQueryAgainstQueryable<Params, Row>(statement, params, queryable, {
          ...executeOptions,
          scope,
        }),
      preparedExecute: <Params>(
        statement: PreparedExecutionImpl<Params>,
        params: Params,
        executeOptions: ActivityExecuteOptions,
      ) =>
        this.ea_runPreparedExecuteAgainstQueryable<Params>(statement, params, queryable, {
          ...executeOptions,
          scope,
        }),
    };
  }

  /** The activity route of a held connection that `owner` wraps: its statements run on `connection`, and its transactions begin there. A held connection must come from {@link ea_acquireRawConnection}. */
  protected ea_connectionRoute(
    connection: SqlConnection,
    owner: TransactionStartTarget,
  ): ActivityRoute {
    const openTransaction = this.#transactions.get(connection);
    return this.queryableRoute(connection, 'connection', () => openTransaction?.activity, {
      transaction:
        openTransaction === undefined
          ? (parent, fn, options) =>
              this.transactionOnHeldConnection(connection, owner, parent, fn, options)
          : savepointOn(openTransaction),
      runtimeWork: false,
    });
  }

  // A connection runs one transaction at a time; a second one would send BEGIN inside the first.
  private async transactionOnHeldConnection<R>(
    connection: SqlConnection,
    owner: TransactionStartTarget,
    parent: ActivityParent,
    fn: (tx: TransactionContext) => PromiseLike<R>,
    options: RuntimeTransactionOptions | undefined,
  ): Promise<R> {
    const openTransaction = this.#transactions.get(connection);
    if (openTransaction !== undefined || this.#startingTransactions.has(connection)) {
      throw transactionAlreadyOpenError(parent, openTransaction?.activity);
    }
    const state: ConnectionState = { clean: true, reason: undefined };
    try {
      return await runTransactionOn(
        {
          [transactionStart]: owner[transactionStart],
          transaction: (start) =>
            this.#beginTransactionOn(connection, owner, parent, start, { endedByCallback: true }),
        },
        fn,
        options,
        state,
      );
    } finally {
      if (!state.clean) await connection.destroy(state.reason).catch(() => undefined);
    }
  }

  /** The `activitySource` member of a held connection that `owner()` wraps. A held connection must come from {@link ea_acquireRawConnection}. */
  protected ea_connectionActivitySource(
    connection: SqlConnection,
    owner: () => TransactionStartTarget,
  ): ActivitySource {
    return {
      startActivity: <K extends ClientActivityKind>(
        activity: StartActivity<K>,
      ): Promise<ActivityHandle<K>> =>
        this.ea_startActivityOnRoute(
          this.ea_connectionRoute(connection, owner()),
          activity,
          undefined,
        ),
      planContentHash: (plan: HashablePlan): Promise<string> =>
        this.ea_planContentHashFor(
          plan,
          'connection',
          this.#transactions.get(connection)?.activity,
        ),
    };
  }

  // Every member is the handle's own, so a wrapper that spreads the handle keeps them all.
  private activityHandle<K extends ClientActivityKind>(
    run: ClientActivityRun<K, SqlMiddlewareContext>,
    route: ActivityRoute,
    endWork: () => void,
  ): ActivityHandle<K> {
    const beneath = (options: RuntimeExecuteOptions | undefined): ActivityExecuteOptions => ({
      ...options,
      activityParent: run,
    });
    const startActivity = <Nested extends ClientActivityKind>(
      activity: StartActivity<Nested>,
    ): Promise<ActivityHandle<Nested>> => {
      try {
        run.assertAcceptsChildren();
      } catch (error) {
        return Promise.reject(error);
      }
      return this.ea_startActivityOnRoute(route, activity, run);
    };
    const planContentHash = (plan: HashablePlan): Promise<string> =>
      this.ea_planContentHashFor(plan, route.scope, run);
    const queryPrepared = <Params, Row>(
      ps: PreparedStatement<Params, Row>,
      params: Params,
      options?: RuntimeExecuteOptions,
    ): AsyncIterableResult<Row> =>
      rowsBeneath(run, () =>
        route.preparedQuery<Params, Row>(
          blindCast<
            PreparedStatementImpl<Params, Row>,
            'prepared statements are created by this runtime implementation'
          >(ps),
          params,
          beneath(options),
        ),
      );
    const executePrepared = async <Params>(
      ps: PreparedExecution<Params>,
      params: Params,
      options?: RuntimeExecuteOptions,
    ): Promise<SqlStatementStats> => {
      run.assertAcceptsChildren();
      return route.preparedExecute<Params>(
        blindCast<
          PreparedExecutionImpl<Params>,
          'prepared statements are created by this runtime implementation'
        >(ps),
        params,
        beneath(options),
      );
    };
    const members: Omit<ActivityHandle<K>, typeof activitySource> = {
      startActivity,
      planContentHash,
      activity: run.activity,
      intercepted: run.intercepted,
      query<Row>(
        plan: (SqlExecutionPlan<unknown> | SqlQueryPlan<unknown>) & { readonly _row?: Row },
        options?: RuntimeExecuteOptions,
      ): AsyncIterableResult<Row> {
        return rowsBeneath(run, () => route.query<Row>(plan, beneath(options)));
      },
      async execute(
        plan: SqlExecutionPlan<unknown> | SqlQueryPlan<unknown>,
        options?: RuntimeExecuteOptions,
      ): Promise<SqlStatementStats> {
        run.assertAcceptsChildren();
        return route.execute(plan, beneath(options));
      },
      inTransaction: () => run.ctx.inTransaction(),
      async transaction<R>(
        fn: (tx: TransactionContext) => PromiseLike<R>,
        options?: RuntimeTransactionOptions,
      ): Promise<R> {
        run.assertAcceptsChildren();
        return route.transaction(run, fn, options);
      },
      end(end: ClientActivityEnd<K>): Promise<void> {
        let ending: Promise<void>;
        try {
          ending = run.end(end);
        } catch (error) {
          endWork();
          return Promise.reject(error);
        }
        return ending.then(endWork, (error: unknown) => {
          endWork();
          throw error;
        });
      },
    };
    // Assigned and not written in the literal: V8 defines a member with a computed key at run time, which cost more than the rest of the handle.
    const handle = blindCast<
      Writable<ActivityHandle<K> & PreparedStatementQueryTarget & PreparedStatementExecuteTarget>,
      'the three members it lacks are assigned next'
    >(members);
    handle[activitySource] = { startActivity, planContentHash };
    handle[preparedStatementQuery] = queryPrepared;
    handle[preparedStatementExecute] = executePrepared;
    return handle;
  }

  /**
   * Returns a raw driver connection, after the contract signature check has finished through the driver; the check only logs, so a signature that cannot be read never stops the connection being taken; when the check's read fails with a connection error, this rejects with that error and takes no connection. Every connection the runtime or a subclass holds must come from here, so the check never waits for a connection its caller holds. SQL issued on it runs below the middleware/codec/telemetry pipeline. It carries its own lifecycle (`release`/`destroy`/`beginTransaction`); the caller owns disposal. It follows the runtime's close rule for connections: see {@link Runtime.close}. Pass the `activityParent` of the activity it is acquired for, so it is admitted after `close()` while that activity is open.
   */
  protected async ea_acquireRawConnection(
    options?: Pick<ActivityExecuteOptions, 'activityParent'>,
  ): Promise<SqlConnection> {
    const { end: endOperation } = this.beginOperation(this.driver, options);
    let connection: SqlConnection;
    try {
      await this.ensureSignatureChecked();
      connection = await this.driver.acquireConnection();
    } finally {
      endOperation();
    }
    // A transaction still open when its connection is released or destroyed can no longer settle, so close() stops waiting for it, and so does whatever waits to begin in it.
    const dispose = async (teardown: () => Promise<void>): Promise<void> => {
      this.#startingTransactions.get(held)?.markInterrupted();
      this.#transactions.get(held)?.connectionGivenUp();
      try {
        await this.#inFlight.track(teardown);
      } finally {
        const ending = this.#transactionWorkOn.get(held)?.();
        this.#transactionWorkOn.delete(held);
        if (ending !== undefined) await ending;
      }
    };
    const held: SqlConnection & Pick<Required<SqlQueryable>, 'queryAll'> = {
      query: (request) => this.trackRows(connection.query(request)),
      queryAll: (request) => {
        const result = connection.queryAll?.(request);
        return result && this.#inFlight.track(() => result);
      },
      execute: (request) => this.#inFlight.track(() => connection.execute(request)),
      beginTransaction: (options) => connection.beginTransaction(options),
      ...ifDefined('explain', connection.explain?.bind(connection)),
      // A connection with a transaction open must not reach another caller, whose statements would run in that transaction.
      release: () =>
        this.#startingTransactions.has(held) || this.#transactions.has(held)
          ? dispose(() => connection.destroy(releasedInTransactionError()))
          : dispose(() => connection.release()),
      destroy: (reason) => dispose(() => connection.destroy(reason)),
    };
    return held;
  }

  // A stream sent directly on a raw connection is work in flight from its first read until the driver answers it, as a statement the runtime streams is; one never read is not.
  private async *trackRows<Row>(rows: AsyncIterable<Row>): AsyncGenerator<Row, void, unknown> {
    const iterator = rows[Symbol.asyncIterator]();
    try {
      let next = await this.#inFlight.track(() => iterator.next());
      while (!next.done) {
        yield next.value;
        next = await iterator.next();
      }
    } finally {
      await iterator.return?.();
    }
  }

  private async setupDriverExecution(exec: SqlExecutionPlan): Promise<void> {
    this.familyAdapter.validatePlan(exec, this.contract);
    this._pendingTelemetry = null;
    this._telemetryCache = null;
    await this.ensureSignatureChecked();
  }

  private ensureSignatureChecked(): Promise<void> {
    this.verifyContractSignaturePromise ??= this.verifyContractSignature().catch(
      (error: unknown) => {
        this.verifyContractSignaturePromise = null;
        throw error;
      },
    );
    return this.verifyContractSignaturePromise;
  }

  // An open activity handle on the runtime is runtime work in flight until its end().
  private beginActivityWork(parent: ActivityParent | undefined): () => void {
    const { end: endOperation } = this.beginOperation(this.driver, { activityParent: parent });
    this.#openActivityHandles++;
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      this.#openActivityHandles--;
      endOperation();
    };
  }

  // A handle never ended, or a transaction left open, keeps close() waiting with no other trace, so close() says so once. openTransactions counts the transactions open at that moment, which close() waits for until they commit or roll back; they count only once close() refuses, because until then they do not hold it.
  private warnWhenWaitingOnlyForUnendedWork(warned: { done: boolean }): void {
    const openTransactions = this.#refusing ? this.#openTransactionWork.count : 0;
    if (warned.done || (this.#openActivityHandles === 0 && openTransactions === 0)) return;
    if (this.#inFlight.count !== this.#openActivityHandles) return;
    warned.done = true;
    this.sqlCtx.log.warn({
      event: 'runtime.close.waiting-for-activities',
      openActivities: this.#openActivityHandles,
      openTransactions,
    });
  }

  // Called synchronously when an operation enters the runtime; returns its in-flight record. Work on the driver is runtime-scope work and throws once refusal has begun, unless it belongs to an open activity, which was admitted when it started and keeps close() waiting until it ends. Work on any other queryable holds a connection, so it is never refused, but it is recorded, so the runtime counts as busy while it runs. A statement on a held connection or a transaction is also recorded there until it is answered, because a transaction or savepoint that begins after it waits for it.
  private beginOperation(
    queryable: SqlQueryable,
    options?: Pick<ActivityExecuteOptions, 'activityParent'>,
  ): OperationRecord {
    const admittedParent = options?.activityParent?.acceptsChildren() === true;
    if (queryable === this.driver && this.#refusing && !admittedParent) {
      throw runtimeClosedError();
    }
    const endInFlight = this.#inFlight.begin();
    if (queryable === this.driver) return { statement: undefined, end: endInFlight };
    const statement =
      this.#transactionOf(queryable)?.beginStatement() ??
      this.beginStatementOnConnection(queryable);
    return {
      statement,
      end: () => {
        statement.recordAnswer();
        endInFlight();
      },
    };
  }

  private beginStatementOnConnection(connection: SqlQueryable): TrackedStatement {
    let unanswered = this.#unansweredOnConnection.get(connection);
    if (unanswered === undefined) {
      unanswered = new UnansweredStatements();
      this.#unansweredOnConnection.set(connection, unanswered);
    }
    return unanswered.begin();
  }

  #transactionOf(queryable: SqlQueryable): OpenTransaction | undefined {
    return queryable instanceof TransactionQueryable
      ? queryable.transaction
      : this.#transactions.get(queryable);
  }

  // A statement sent through an activity handle is the activity's child; one sent on an open transaction, or on its connection, is the transaction's.
  private parentOf(
    transaction: OpenTransaction | undefined,
    options: ActivityExecuteOptions | undefined,
  ): ActivityParent | undefined {
    transaction?.assertAcceptsStatements();
    const openTransaction = transaction?.activity;
    const activityParent = options?.activityParent;
    if (activityParent === undefined) return openTransaction;
    if (openTransaction !== undefined && !activityParent.ctx.inTransaction()) {
      throw activityOutsideTransactionError(activityParent, openTransaction);
    }
    return activityParent;
  }

  protected getListDecoder(): ListDecoder {
    return sqlNativeArrayListDecoder;
  }

  /**
   * The rows of a query, which is sent on the first read. `bind` calls `send` instead of returning what it bound, so that a query waits as often as `execute()` does before the driver is called, and statements that start together are sent in the order they start.
   */
  #statementRows<Row>(
    plan: QueryPlan,
    queryable: SqlQueryable,
    options: ActivityExecuteOptions | undefined,
    bind: (
      run: SqlStatementActivityRun,
      codecCtx: SqlCodecCallContext,
      send: (bound: BoundQuery) => Promise<StatementSteps<Row>>,
    ) => Promise<StatementSteps<Row>>,
  ): AsyncIterableResult<Row> {
    this.ensureCodecRegistryValidated();
    const { codecCtx, contextFields } = this.createQueryContexts(options);
    let operation: OperationRecord | undefined;
    let transaction: OpenTransaction | undefined;
    let sent: { readonly exec: SqlExecutionPlan; readonly at: number } | undefined;
    let thrownIn = false;

    return new AsyncIterableResult(
      new StatementRows<SqlExecutionPlan, SqlParamRefMutator, SqlMiddlewareContext, Row>({
        begin: () => {
          operation = this.beginOperation(queryable, options);
          transaction = this.#transactionOf(queryable);
          const parent = this.#statementParent(operation, queryable, transaction, options);
          return { middleware: this.middleware, plan, context: contextFields, parent };
        },
        open: (run) =>
          bind(run, codecCtx, async ({ exec, request, decodeContext }) => {
            const decodeRow = recordDecoder(decodeContext, codecCtx, this.getListDecoder());
            transaction?.assertOpen();
            await this.setupDriverExecution(exec);
            sent = { exec, at: Date.now() };
            checkAborted(codecCtx, 'stream');

            let fromDriver = false;
            let whole:
              | {
                  readonly columns: readonly string[];
                  readonly decode: RowDecoder<readonly unknown[]>;
                }
              | undefined;
            const steps = await run.openRows(
              exec,
              this.#wrapSend(
                operation,
                queryable,
                exec,
                run.activity.id,
                codecCtx,
                transaction,
                (): DriverAnswer | Promise<DriverAnswer> => {
                  fromDriver = true;
                  const statement = operation?.statement;
                  const result = queryable.queryAll?.(request);
                  if (result === undefined) {
                    const rows = queryable.query<SqlRecord>(request);
                    return statement === undefined
                      ? rows
                      : onFirstAnswer(rows, () => statement.recordAnswer());
                  }
                  return result.then((all) => {
                    statement?.recordAnswer();
                    const { columns, rows } = all;
                    const decode = valuesDecoder(
                      columns,
                      decodeContext,
                      codecCtx,
                      this.getListDecoder(),
                    );
                    whole = { columns, decode };
                    return rows;
                  });
                },
              ),
              (row) => {
                // The first row is here, so close() no longer waits for the statement.
                operation?.end();
                const decoded =
                  whole !== undefined && isValues(row)
                    ? whole.decode(row)
                    : fromDriver
                      ? decodeRow(asRecord(row))
                      : awaitRowValues(asRecord(row), decodeContext, codecCtx).then(decodeRow);
                return blindCast<
                  Row | Promise<Row>,
                  'decoded SQL rows match the query plan result type'
                >(decoded);
              },
              (row) =>
                whole !== undefined && isValues(row) ? recordOf(whole.columns, row) : asRecord(row),
            );

            let readBefore = false;
            return {
              // Checked before the driver is asked for another row, so that none is read after an abort.
              next: () => {
                if (readBefore) checkAborted(codecCtx, 'stream');
                readBefore = true;
                return steps.next();
              },
              close: (thrown) => {
                thrownIn = thrown !== undefined;
                return steps.close(thrown);
              },
            };
          }),
        ended: (outcome) => {
          // Before the `activityEnded` hooks, which may open a savepoint that waits for this statement.
          operation?.statement?.recordAnswer();
          if (sent === undefined) return;
          operation?.end();
          if (outcome === 'stopped' && !thrownIn) return;
          this.recordTelemetry(
            sent.exec,
            outcome === 'succeeded' ? 'success' : 'runtime-error',
            Date.now() - sent.at,
          );
        },
        closed: () => operation?.end(),
      }),
    );
  }

  /** Returns a function that calls `send`, which hands the statement to the driver, unless `transaction` has ended. If a transaction holds the statement back, it waits for the end of that transaction first, or until the caller aborts. */
  #wrapSend<Answer>(
    operation: OperationRecord | undefined,
    queryable: SqlQueryable,
    { ast }: SqlExecutionPlan,
    activityId: string,
    ctx: SqlCodecCallContext,
    transaction: OpenTransaction | undefined,
    send: () => Answer,
  ): () => Answer | Promise<Awaited<Answer>> {
    const statement = operation?.statement;
    const sendNow = () => {
      transaction?.assertOpen();
      operation?.parent?.sentIn(this.#placeOf(queryable));
      return send();
    };
    if (statement === undefined) return sendNow;
    const describe = () => ({
      activityId,
      statementKind: ast.kind,
      tables: [...new Set(collectTableSources(ast).map(({ name }) => name))],
    });
    return () => statement.sendWhenNotHeldBack(sendNow, { describe, log: this.sqlCtx.log, ctx });
  }

  /** The parent to which a statement reports. On a held connection or a transaction, it follows the statement into a transaction that was opened later. */
  #statementParent(
    operation: OperationRecord,
    queryable: SqlQueryable,
    transaction: OpenTransaction | undefined,
    options: ActivityExecuteOptions | undefined,
  ): ActivityParent | undefined {
    const parent = this.parentOf(transaction, options);
    if (queryable === this.driver || !this.#holdFinishedChildren) return parent;
    operation.parent = new StatementParent(parent, transaction?.activity);
    return operation.parent;
  }

  #placeOf(queryable: SqlQueryable): PlaceOnDatabase {
    return queryable instanceof TransactionQueryable
      ? queryable.transaction.placeOnDatabase()
      : (this.#transactionsOnDatabase.get(queryable)?.placeOnDatabase ?? nowhere);
  }

  private createQueryContexts(options: RuntimeExecuteOptions | undefined): {
    readonly codecCtx: SqlCodecCallContext;
    readonly contextFields: ActivityContextFields<SqlMiddlewareContext>;
  } {
    const signal = options?.signal;
    const scope = options?.scope ?? 'runtime';
    const codecCtx: SqlCodecCallContext = signal === undefined ? {} : { signal };
    const contextFields: ActivityContextFields<SqlMiddlewareContext> = {
      ...this.sqlCtx,
      ...ifDefined('signal', signal),
      ...(scope !== 'runtime' ? { scope } : {}),
    };
    return { codecCtx, contextFields };
  }

  private async prepareOperation(
    plan: SqlExecutionPlan<unknown> | SqlQueryPlan<unknown>,
    codecCtx: SqlCodecCallContext,
    run: SqlStatementActivityRun,
  ): Promise<SqlExecutionPlan> {
    checkAborted(codecCtx, 'stream');

    if (isExecutionPlan(plan)) {
      const mutator: SqlRuntimeParamRefMutator = createSqlParamRefMutator(plan);
      await run.beforeEncode(plan, mutator);
      return Object.freeze({
        ...plan,
        params: await encodeParams(
          { ...plan, params: mutator.currentParams() },
          codecCtx,
          this.contractCodecs,
        ),
      });
    }

    const compiled = await this.compilePlan(plan, run.ctx);
    const draft = this.lowerToDraft(compiled);
    const mutator: SqlRuntimeParamRefMutator = createSqlParamRefMutator(draft);
    await run.beforeEncode(draft, mutator);
    const draftWithMutations: SqlExecutionPlan = Object.freeze({
      ...draft,
      params: mutator.currentParams(),
    });
    return this.encodeDraftParams(draftWithMutations, codecCtx);
  }

  /** Query rows against a caller-supplied queryable through the shared preparation pipeline. A held connection must come from {@link ea_acquireRawConnection}. */
  protected ea_queryAgainstQueryable<Row>(
    plan: SqlExecutionPlan<unknown> | SqlQueryPlan<unknown>,
    queryable: SqlQueryable,
    options?: ActivityExecuteOptions,
  ): AsyncIterableResult<Row> {
    return this.#statementRows(plan, queryable, options, async (run, codecCtx, send) => {
      const exec = await this.prepareOperation(plan, codecCtx, run);
      return send({
        exec,
        request: { sql: exec.sql, params: exec.params },
        decodeContext: buildDecodeContext(exec.ast, this.contractCodecs),
      });
    });
  }

  /** Execute statistics against a caller-supplied queryable through the shared preparation pipeline. A held connection must come from {@link ea_acquireRawConnection}. */
  protected async ea_executeStatisticsAgainstQueryable(
    plan: SqlExecutionPlan<unknown> | SqlQueryPlan<unknown>,
    queryable: SqlQueryable,
    options?: ActivityExecuteOptions,
  ): Promise<SqlStatementStats> {
    const operation = this.beginOperation(queryable, options);
    try {
      return await this.executeStatisticsInFlight(plan, queryable, options, operation);
    } finally {
      operation.end();
    }
  }

  private async executeStatisticsInFlight(
    plan: SqlExecutionPlan<unknown> | SqlQueryPlan<unknown>,
    queryable: SqlQueryable,
    options: ActivityExecuteOptions | undefined,
    operation: OperationRecord,
  ): Promise<SqlStatementStats> {
    this.ensureCodecRegistryValidated();

    const { codecCtx, contextFields } = this.createQueryContexts(options);
    return this.executeOn(
      queryable,
      options,
      operation,
      plan,
      contextFields,
      async (run, transaction) => {
        const exec = await this.prepareOperation(plan, codecCtx, run);
        return this.executeEncodedPlan(run, exec, transaction, codecCtx, operation, queryable, () =>
          queryable.execute({ sql: exec.sql, params: exec.params }),
        );
      },
    );
  }

  /** The middleware a statement runs with. When one can refuse it in `activityStarted`, the statement's own code never runs, so an entry of the runtime's own records it as answered before the `activityEnded` hooks of the others, which may open a savepoint and wait for it. */
  private middlewareOf({ statement }: OperationRecord): readonly SqlMiddleware[] {
    if (statement === undefined || !this.#canRefuseStart) return this.middleware;
    const answerRecorder: SqlMiddleware = {
      name: 'statement-answered',
      familyId: 'sql',
      activityEnded: async () => statement.recordAnswer(),
    };
    return [answerRecorder, ...this.middleware];
  }

  private executeOn(
    queryable: SqlQueryable,
    options: ActivityExecuteOptions | undefined,
    operation: OperationRecord,
    plan: QueryPlan,
    context: ActivityContextFields<SqlMiddlewareContext>,
    body: (
      run: SqlStatementActivityRun,
      transaction: OpenTransaction | undefined,
    ) => Promise<SqlStatementStats>,
  ): Promise<SqlStatementStats> {
    const transaction = this.#transactionOf(queryable);
    return executeStatement(
      {
        middleware: this.middlewareOf(operation),
        plan,
        context,
        parent: this.#statementParent(operation, queryable, transaction, options),
      },
      async (run) => {
        try {
          return await body(run, transaction);
        } finally {
          operation.statement?.recordAnswer();
        }
      },
    );
  }

  private async executeEncodedPlan(
    run: SqlStatementActivityRun,
    exec: SqlExecutionPlan,
    transaction: OpenTransaction | undefined,
    codecCtx: SqlCodecCallContext,
    operation: OperationRecord,
    queryable: SqlQueryable,
    driverCall: () => Promise<SqlStatementStats>,
  ): Promise<SqlStatementStats> {
    transaction?.assertOpen();
    await this.setupDriverExecution(exec);
    checkAborted(codecCtx, 'stream');

    const startedAt = Date.now();
    let telemetryOutcome: TelemetryOutcome = 'success';
    try {
      return await run.runExecute(
        exec,
        this.#wrapSend(
          operation,
          queryable,
          exec,
          run.activity.id,
          codecCtx,
          transaction,
          driverCall,
        ),
      );
    } catch (error) {
      telemetryOutcome = 'runtime-error';
      throw error;
    } finally {
      this.recordTelemetry(exec, telemetryOutcome, Date.now() - startedAt);
    }
  }

  async prepare<D extends Declaration<CT>, Row, CT extends CodecTypesBase = CodecTypesBase>(
    declaration: D,
    callback: PrepareCallback<D, Row>,
  ): Promise<PreparedFor<ParamsFromDeclaration<D, CT>, Row>> {
    this.ensureCodecRegistryValidated();
    assertListParametersAvailable(declaration, this.contract);

    const bindSiteParams = buildBindSiteParams(declaration);

    const userPlan = callback(bindSiteParams);
    const finalPlan = await this.compilePlan(
      userPlan,
      createContextBeneath<SqlMiddlewareContext>(this.sqlCtx, undefined),
    );

    const orderedRefs = collectOrderedParamRefs(finalPlan.ast);

    // Type-level detection isn't achievable across chained-builder generics.
    const referencedNames = new Set<string>();
    for (const ref of orderedRefs) {
      if (ref.kind === 'prepared-param-ref') referencedNames.add(ref.name);
    }
    const missing = Object.keys(declaration).filter((name) => !referencedNames.has(name));
    if (missing.length > 0) {
      throw runtimeError(
        'RUNTIME.PREPARE_UNUSED_PARAM',
        `Prepared statement declaration includes parameter${missing.length === 1 ? '' : 's'} not referenced by the callback's plan: ${missing.join(', ')}`,
        { unused: missing },
      );
    }

    const lowered = this.adapter.lower(finalPlan.ast, {
      contract: this.contract,
      params: orderedRefs.map((r) => (r.kind === 'param-ref' ? r.value : undefined)),
    });

    const decodeContext = buildDecodeContext(finalPlan.ast, this.contractCodecs);
    const paramMetadata = deriveParamMetadata(finalPlan.ast);

    const internals: LoweredPreparedStatement = Object.freeze({
      sql: lowered.sql,
      ast: finalPlan.ast,
      meta: finalPlan.meta,
      slots: lowered.params,
      decodeContext,
      paramMetadata,
    });

    // The plan's declared result picks the handle: a statement reporting an
    // affected-row count prepares into one that executes, everything else into
    // one that streams rows. The cast carries that runtime choice into the
    // conditional type `PreparedFor` states for the caller.
    const prepared =
      finalPlan.ast.kind === 'raw-query' && finalPlan.ast.result.kind === 'affected-count'
        ? new PreparedExecutionImpl<ParamsFromDeclaration<D, CT>>(internals)
        : new PreparedStatementImpl<ParamsFromDeclaration<D, CT>, Row>(internals);

    return blindCast<
      PreparedFor<ParamsFromDeclaration<D, CT>, Row>,
      "the plan's declared result decides the handle, and PreparedFor states that same choice in the type"
    >(prepared);
  }

  /** Query prepared rows against a caller-supplied queryable through the full pipeline. A held connection must come from {@link ea_acquireRawConnection}. */
  protected ea_runPreparedQueryAgainstQueryable<P, Row>(
    ps: PreparedStatementImpl<P, Row>,
    userParams: unknown,
    queryable: SqlQueryable,
    options?: ActivityExecuteOptions,
  ): AsyncIterableResult<Row> {
    return this.#statementRows(ps, queryable, options, (run, codecCtx, send) =>
      this.#bindPrepared(run, ps, userParams, codecCtx, send),
    );
  }

  async #bindPrepared<P, Row, Sent>(
    run: SqlStatementActivityRun,
    ps: PreparedStatementImpl<P, Row>,
    userParams: unknown,
    codecCtx: SqlCodecCallContext,
    send: (bound: BoundQuery) => Promise<Sent>,
  ): Promise<Sent> {
    checkAborted(codecCtx, 'stream');

    // Resolve slot order to unencoded values so `beforeEncode`'s
    // mutator sees pre-encode user values for prepared-param slots
    // and can override them before encode runs.
    const preEncodeValues = resolvePreparedSlotValues(ps, userParams);
    const preEncodeExec: SqlExecutionPlan = {
      sql: ps.sql,
      params: preEncodeValues,
      ast: ps.ast,
      meta: ps.meta,
    };

    const mutator: SqlRuntimeParamRefMutator = createSqlParamRefMutator(preEncodeExec);
    await run.beforeEncode(preEncodeExec, mutator);

    const encodedParams = await encodeParamsWithMetadata(
      mutator.currentParams(),
      ps.paramMetadata,
      codecCtx,
      this.contractCodecs,
    );
    const exec: SqlExecutionPlan = {
      sql: ps.sql,
      params: encodedParams,
      ast: ps.ast,
      meta: ps.meta,
    };

    const handles = this.#preparedStatementHandles;
    const request: PreparedExecuteRequest = {
      sql: exec.sql,
      params: exec.params,
      preparedStatementHandle: {
        get: () => handles.get(ps),
        set: (value) => {
          handles.set(ps, value);
        },
      },
    };

    return send({ exec, request, decodeContext: ps.decodeContext });
  }

  /** Execute a prepared statement's statistics against a caller-supplied queryable through the full pipeline. A held connection must come from {@link ea_acquireRawConnection}. */
  protected async ea_runPreparedExecuteAgainstQueryable<P>(
    ps: PreparedExecutionImpl<P>,
    userParams: unknown,
    queryable: SqlQueryable,
    options?: ActivityExecuteOptions,
  ): Promise<SqlStatementStats> {
    const operation = this.beginOperation(queryable, options);
    try {
      return await this.runPreparedExecuteInFlight(ps, userParams, queryable, options, operation);
    } finally {
      operation.end();
    }
  }

  private async runPreparedExecuteInFlight<P>(
    ps: PreparedExecutionImpl<P>,
    userParams: unknown,
    queryable: SqlQueryable,
    options: ActivityExecuteOptions | undefined,
    operation: OperationRecord,
  ): Promise<SqlStatementStats> {
    this.ensureCodecRegistryValidated();

    const { codecCtx, contextFields } = this.createQueryContexts(options);
    return this.executeOn(queryable, options, operation, ps, contextFields, (run, transaction) =>
      this.executePrepared(run, ps, userParams, queryable, transaction, codecCtx, operation),
    );
  }

  private async executePrepared<P>(
    run: SqlStatementActivityRun,
    ps: PreparedExecutionImpl<P>,
    userParams: unknown,
    queryable: SqlQueryable,
    transaction: OpenTransaction | undefined,
    codecCtx: SqlCodecCallContext,
    operation: OperationRecord,
  ): Promise<SqlStatementStats> {
    checkAborted(codecCtx, 'stream');

    // Slot order resolves to unencoded values first so `beforeEncode`'s
    // mutator sees pre-encode user values and can override them before encode
    // runs — the same split the ad-hoc execute path takes.
    const preEncodeValues = resolvePreparedSlotValues(ps, userParams);
    const preEncodeExec: SqlExecutionPlan = {
      sql: ps.sql,
      params: preEncodeValues,
      ast: ps.ast,
      meta: ps.meta,
    };

    const mutator: SqlRuntimeParamRefMutator = createSqlParamRefMutator(preEncodeExec);
    await run.beforeEncode(preEncodeExec, mutator);

    const exec: SqlExecutionPlan = {
      sql: ps.sql,
      params: await encodeParamsWithMetadata(
        mutator.currentParams(),
        ps.paramMetadata,
        codecCtx,
        this.contractCodecs,
      ),
      ast: ps.ast,
      meta: ps.meta,
    };
    const handles = this.#preparedStatementHandles;
    const request: PreparedExecuteRequest = {
      sql: exec.sql,
      params: exec.params,
      preparedStatementHandle: {
        get: () => handles.get(ps),
        set: (value) => {
          handles.set(ps, value);
        },
      },
    };

    return this.executeEncodedPlan(run, exec, transaction, codecCtx, operation, queryable, () =>
      queryable.execute(request),
    );
  }

  async connection(
    options?: Pick<ActivityExecuteOptions, 'activityParent'>,
  ): Promise<RuntimeConnection> {
    return this.openConnection(options);
  }

  private async openConnection(
    options?: Pick<ActivityExecuteOptions, 'activityParent'>,
  ): Promise<RuntimeConnection & TransactionStartTarget> {
    const parent = options?.activityParent;
    const driverConn = await this.ea_acquireRawConnection(options);
    const self = this;

    const wrappedConnection: RuntimeConnection &
      TransactionStartTarget &
      ActivitySourceTarget &
      PreparedStatementQueryTarget &
      PreparedStatementExecuteTarget = {
      [transactionStart]: createTransactionStart(),
      transaction(options?: RuntimeTransactionOptions): Promise<RuntimeTransaction> {
        return self.ea_beginTransactionOn(driverConn, wrappedConnection, parent, options);
      },
      [activitySource]: self.ea_connectionActivitySource(driverConn, () => wrappedConnection),
      release: () => driverConn.release(),
      destroy: (reason?: unknown) => driverConn.destroy(reason),
      query<Row>(
        plan: (SqlExecutionPlan<unknown> | SqlQueryPlan<unknown>) & { readonly _row?: Row },
        options?: RuntimeExecuteOptions,
      ): AsyncIterableResult<Row> {
        return self.ea_queryAgainstQueryable<Row>(plan, driverConn, {
          ...options,
          scope: 'connection',
        });
      },
      execute(
        plan: SqlExecutionPlan<unknown> | SqlQueryPlan<unknown>,
        options?: RuntimeExecuteOptions,
      ): Promise<SqlStatementStats> {
        return self.ea_executeStatisticsAgainstQueryable(plan, driverConn, {
          ...options,
          scope: 'connection',
        });
      },
      [preparedStatementQuery]<Params, Row>(
        ps: PreparedStatement<Params, Row>,
        params: Params,
        options?: RuntimeExecuteOptions,
      ): AsyncIterableResult<Row> {
        return self.ea_runPreparedQueryAgainstQueryable<Params, Row>(
          blindCast<
            PreparedStatementImpl<Params, Row>,
            'prepared statements are created by this runtime implementation'
          >(ps),
          params,
          driverConn,
          { ...options, scope: 'connection' },
        );
      },
      [preparedStatementExecute]<Params>(
        ps: PreparedExecution<Params>,
        params: Params,
        options?: RuntimeExecuteOptions,
      ): Promise<SqlStatementStats> {
        return self.ea_runPreparedExecuteAgainstQueryable<Params>(
          blindCast<
            PreparedExecutionImpl<Params>,
            'prepared statements are created by this runtime implementation'
          >(ps),
          params,
          driverConn,
          { ...options, scope: 'connection' },
        );
      },
    };

    return wrappedConnection;
  }

  /**
   * Begins a transaction on `connection`, which `owner` wraps, as a transaction activity. When the transaction's `activityStarted` hooks refuse the start, no `BEGIN` is sent, `owner` is recorded as clean, and `withTransaction` releases it; after any other start failure it destroys it. The transaction's `activityStarted` hooks run before `BEGIN`, and `BEGIN` waits until the database has answered the statements sent on `connection` before it, because a statement that reached the database after `BEGIN` would be undone by a rollback. `BEGIN` doesn't wait for a statement that a middleware hook or codec is still delaying: see {@link UnansweredStatements.prepareForTransaction}. Every statement sent on the transaction, or on `connection`, from the end of `BEGIN` until `commit()` or `rollback()` is called is the transaction's child, and is finalized when the transaction ends, with its outcome. For a statement that was started before and is sent while the transaction is open, see {@link StatementParent}. Once `commit()` or `rollback()` is called, a statement sent on the transaction is refused when it starts, and one started earlier that has not reached the driver yet is refused with `RUNTIME.TRANSACTION_CLOSED`, so neither runs after the `COMMIT` or `ROLLBACK`. `commit()` and `rollback()` resolve after every finalization hook has run. A subclass begins its transactions here, on a connection from {@link ea_acquireRawConnection}.
   */
  protected ea_beginTransactionOn(
    connection: SqlConnection,
    owner: TransactionStartTarget,
    parent: ActivityParent | undefined,
    options?: RuntimeTransactionOptions,
  ): Promise<RuntimeTransaction> {
    return this.#beginTransactionOn(connection, owner, parent, options, { endedByCallback: false });
  }

  async #beginTransactionOn(
    connection: SqlConnection,
    owner: TransactionStartTarget,
    parent: ActivityParent | undefined,
    options: RuntimeTransactionOptions | undefined,
    { endedByCallback }: { readonly endedByCallback: boolean },
  ): Promise<RuntimeTransaction> {
    owner[transactionStart].refusedBeforeBegin = true;
    const timeout = validateTransactionTimeout(options?.timeout);
    const { timeout: _timeout, ...driverOptions } = options ?? {};
    owner[transactionStart].refusedBeforeBegin = false;
    const endOpenWork = this.#openTransactionWork.begin();
    let resolveEnded = noWork;
    const ended = new Promise<void>((resolve) => {
      resolveEnded = resolve;
    });
    let transactions = this.#transactionsOnDatabase.get(connection);
    if (transactions === undefined) {
      transactions = new TransactionsOnConnection();
      this.#transactionsOnDatabase.set(connection, transactions);
    }
    const onDatabase = transactions;
    let begun: ReturnType<TransactionsOnConnection['begin']> | undefined;
    const recordEnd = () => {
      if (begun !== undefined) onDatabase.remove(begun);
      resolveEnded();
    };
    const endTransactionWork = () => {
      endOpenWork();
      recordEnd();
    };
    this.#transactionWorkOn.set(connection, endTransactionWork);
    const interruption = new InterruptionSignal();
    this.#startingTransactions.set(connection, interruption);
    const unanswered = this.#unansweredOnConnection.get(connection);
    const earlier = unanswered?.active ? unanswered.statements : undefined;
    let activity: TransactionActivityRun<SqlMiddlewareContext>;
    try {
      activity = await startTransactionActivity<SqlMiddlewareContext>({
        middleware: this.middleware,
        context: { ...this.sqlCtx, scope: 'transaction' },
        parent,
        holdFinishedChildren: this.#holdFinishedChildren,
      });
    } catch (error) {
      endTransactionWork();
      this.#startingTransactions.delete(connection);
      owner[transactionStart].refusedBeforeBegin = true;
      throw error;
    }
    const start = { activity, startFailed: false };
    let driverTx: SqlTransaction;
    try {
      // After the hooks for the start, because one of them may await an earlier statement.
      if (unanswered !== undefined && earlier !== undefined)
        await interruption.waitUntilDoneOrInterrupted(
          unanswered.prepareForTransaction(endedByCallback ? ended : undefined, earlier),
        );
      if (interruption.interrupted) throw releasedInTransactionError();
      begun = onDatabase.begin(start);
      try {
        driverTx = await connection.beginTransaction(
          options === undefined ? undefined : driverOptions,
        );
      } catch (error) {
        start.startFailed = true;
        throw error;
      }
      if (interruption.interrupted) throw releasedInTransactionError();
    } catch (error) {
      endTransactionWork();
      this.#startingTransactions.delete(connection);
      await activity.end({ by: 'rollback', outcome: 'failed', commitAttempted: false });
      throw interruption.interrupted && !isStructuredError(error)
        ? releasedInTransactionError(error)
        : error;
    }
    const transaction = new OuterTransaction(
      this.#transactionRuntime,
      connection,
      driverTx,
      activity,
      { databaseEnded: recordEnd, finished: endOpenWork },
      timeout,
    );
    this.#startingTransactions.delete(connection);
    onDatabase.accept(begun, transaction.openTransaction.placeOnDatabase);
    return transaction;
  }

  telemetry(): RuntimeTelemetryEvent | null {
    const pending = this._pendingTelemetry;
    if (pending === null) return null;
    if (this._telemetryCache === null) {
      this._telemetryCache = Object.freeze({
        lane: pending.lane,
        target: pending.target,
        fingerprint: computeSqlFingerprint(pending.sql),
        outcome: pending.outcome,
        ...ifDefined('durationMs', pending.durationMs),
      });
    }
    return this._telemetryCache;
  }

  close(): Promise<void> {
    this.closePromise ??= this.closeDriverAfterWork();
    return this.closePromise;
  }

  private async closeDriverAfterWork(): Promise<void> {
    await this.refuseAfterWork();
    if (this.ownsDriver) await this.driver.close();
  }

  // With 'when-idle', refusal begins once the runtime has been idle for one turn of the event loop (a setTimeout(0)): no database work in flight, and none started since the timer was set. A chain of dependent queries that keeps the runtime busy from the close onward, such as an ORM write and its reload, is admitted to its end. With 'at-once', close() has already started refusing.
  // With 'at-once' nothing is awaited before the refusal flag is set, so it is set inside the call of close().
  private async refuseAfterWork(): Promise<void> {
    const warned = { done: false };
    if (this.closeRefusal === 'when-idle') {
      await this.waitForIdleTurn(warned);
    }
    this.#refusing = true;
    this.warnWhenWaitingOnlyForUnendedWork(warned);
    while (this.#inFlight.active || this.#openTransactionWork.active) {
      await this.#inFlight.drained();
      this.warnWhenWaitingOnlyForUnendedWork(warned);
      await this.#openTransactionWork.drained();
    }
  }

  private async waitForIdleTurn(warned: { done: boolean }): Promise<void> {
    for (;;) {
      const startedBefore = this.#inFlight.started;
      await new Promise<void>((resolve) => scheduleTimer(resolve, 0));
      if (!this.#inFlight.active && this.#inFlight.started === startedBefore) {
        return;
      }
      this.warnWhenWaitingOnlyForUnendedWork(warned);
      await this.#inFlight.drained();
    }
  }

  private ensureCodecRegistryValidated(): void {
    if (!this.codecRegistryValidated) {
      validateCodecRegistryCompleteness(this.codecDescriptors, this.contract);
      this.codecRegistryValidated = true;
    }
  }

  private async verifyContractSignature(): Promise<void> {
    const expectedStorageHash = this.contract.storage.storageHash;
    const expectedProfileHash = this.contract.profileHash ?? null;
    const expected = { storageHash: expectedStorageHash, profileHash: expectedProfileHash };

    let readResult: ContractSignatureReadResult;
    try {
      readResult = await this.familyAdapter.signatureReader.readSignature(this.driver);
    } catch (error) {
      const unreachable = unreachableDatabaseError(error);
      if (unreachable !== undefined) {
        throw unreachable;
      }
      const corrupt = isStructuredError(error) && error.code === 'CONTRACT.SIGNATURE_ROW_CORRUPT';
      this.sqlCtx.log.warn({
        code: corrupt ? 'CONTRACT.SIGNATURE_ROW_CORRUPT' : 'CONTRACT.SIGNATURE_READ_FAILED',
        scope: 'contract-signature-verification',
        expected,
        actual: null,
        message: corrupt
          ? 'Contract signature in database could not be decoded'
          : 'Contract signature could not be read from database',
        error: describeSignatureReadError(error),
      });
      return;
    }

    if (readResult.kind === 'earlier-contract') {
      this.sqlCtx.log.warn({
        code: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
        scope: 'contract-signature-verification',
        expected,
        actual: null,
        message:
          'The records Prisma keeps for itself in this database are behind the installed release of Prisma, so the contract the database matches cannot be read. Run the command the project already uses to change its database: `prisma db migrate` in a project that applies migrations, `prisma db update` in one that changes its database with `db update`, or `prisma db sign` in one that only signs it. Each brings the records Prisma keeps for itself up to date before it does its usual work.',
      });
      return;
    }

    if (readResult.kind !== 'present') {
      this.sqlCtx.log.warn({
        code: 'CONTRACT.SIGNATURE_MISSING',
        scope: 'contract-signature-verification',
        expected,
        actual: null,
        message: 'Contract signature not found in database',
      });
      return;
    }

    const signature = readResult.record;
    const storageHashMatch = signature.storageHash === expectedStorageHash;
    const profileHashMatch =
      expectedProfileHash === null || signature.profileHash === expectedProfileHash;

    if (!storageHashMatch || !profileHashMatch) {
      this.sqlCtx.log.warn({
        code: 'CONTRACT.SIGNATURE_MISMATCH',
        scope: 'contract-signature-verification',
        expected,
        actual: { storageHash: signature.storageHash, profileHash: signature.profileHash ?? null },
        message:
          'The database is signed with a different contract than the one this client was built with',
      });
    }
  }

  private recordTelemetry(
    plan: SqlExecutionPlan,
    outcome: TelemetryOutcome,
    durationMs?: number,
  ): void {
    this._pendingTelemetry = {
      lane: plan.meta.lane,
      target: this.contract.target,
      sql: plan.sql,
      outcome,
      durationMs,
    };
    this._telemetryCache = null;
  }
}

function activityOutsideTransactionError(
  parent: ActivityParent,
  openTransaction: ActivityParent,
): Error {
  return runtimeError(
    'RUNTIME.ACTIVITY_OUTSIDE_TRANSACTION',
    `Work was sent through a '${parent.activity.kind}' activity onto a connection whose open transaction the activity is not part of. Start the activity on the transaction instead.`,
    {
      kind: parent.activity.kind,
      id: parent.activity.id,
      transactionId: openTransaction.activity.id,
    },
  );
}

function transactionAlreadyOpenError(
  parent: ActivityParent,
  openTransaction: ActivityParent | undefined,
): Error {
  return runtimeError(
    'RUNTIME.TRANSACTION_ALREADY_OPEN',
    `A transaction is already open on this connection; a '${parent.activity.kind}' activity cannot begin another until it commits or rolls back.`,
    {
      kind: parent.activity.kind,
      id: parent.activity.id,
      transactionId: openTransaction?.activity.id,
    },
  );
}

function noWork(): void {}

type Writable<T> = { -readonly [Member in keyof T]: T[Member] };

type SqlRecord = Record<string, unknown>;

/** What a driver answers a query with: records from `query()`, or lists of values or records from `queryAll()`. */
type DriverAnswer = AsyncIterable<SqlRecord> | ReadonlyArray<SqlRecord | readonly unknown[]>;

function isValues(row: SqlRecord | readonly unknown[]): row is readonly unknown[] {
  return Array.isArray(row);
}

/** A list that `queryAll()` did not give is read like any other row, so that its missing columns are reported. */
function asRecord(row: SqlRecord | readonly unknown[]): SqlRecord {
  return blindCast<SqlRecord, 'a driver row that is not a list of values is a record'>(row);
}

function isConnectionFailure(error: unknown): error is Error {
  return (
    SqlConnectionError.is(error) ||
    (isStructuredError(error) &&
      (error.code === 'DRIVER.NOT_CONNECTED' || error.code === 'DRIVER.CONNECTION_FAILED'))
  );
}

/** The driver's error when the signature read failed because the database could not be reached, unwrapped from the `CONTRACT.SIGNATURE_READ_FAILED` the signature readers wrap a `SqlConnectionError` in. */
function unreachableDatabaseError(error: unknown): Error | undefined {
  const driverError =
    isStructuredError(error) && error.code === 'CONTRACT.SIGNATURE_READ_FAILED'
      ? error.cause
      : error;
  return isConnectionFailure(driverError) ? driverError : undefined;
}

function describeSignatureReadError(error: unknown): {
  readonly message: string;
  readonly code?: string;
  readonly why?: string;
} {
  if (isStructuredError(error)) {
    return { code: error.code, message: error.message, ...ifDefined('why', error.why) };
  }
  return { message: error instanceof Error ? error.message : String(error) };
}

// Rows of a handle's statement, refused at the first read when the handle no longer accepts children, before the route takes a connection or session.
function rowsBeneath<Row>(
  run: ClientActivityRun<ClientActivityKind, SqlMiddlewareContext>,
  rows: () => AsyncIterableResult<Row>,
): AsyncIterableResult<Row> {
  return new AsyncIterableResult(
    new RowsOnFirstRead(() => {
      run.assertAcceptsChildren();
      return rows();
    }),
  );
}

/**
 * Minimal structural type `withTransaction` depends on — anything that can open a connection. A connection the runtime made also carries its last transaction start, and its transactions carry their settlement; `withTransaction` reads both to decide whether a failure left the connection clean and which error to report.
 */
export interface ConnectionProvider {
  connection(
    options?: Pick<ActivityExecuteOptions, 'activityParent'>,
  ): Promise<Pick<RuntimeConnection, 'transaction' | 'release' | 'destroy'>>;
}

interface ConnectionState {
  clean: boolean;
  reason: unknown;
}

/**
 * Adds a client's members to the context `withTransaction` passes. The context's own members, except those that `members` replaces, are copied as they are defined, so an accessor such as `invalidated` keeps reading the transaction's state, and they are hidden from a spread. A data property has the value it had at the call; changing it on the context later does not change it here. The context is not the prototype, because the memory of the finished transaction would then stay in use for much longer; see `docs/reference/freeing-query-memory.md`.
 */
export function withTransactionMembers<TMembers extends object>(
  txCtx: TransactionContext,
  members: TMembers & { readonly invalidated?: never },
): TransactionContext & TMembers {
  const tx = Object.assign(
    castAs<TransactionContext>(Object.create(Object.getPrototypeOf(txCtx))),
    members,
  );
  for (const key of Reflect.ownKeys(txCtx)) {
    if (Object.hasOwn(tx, key)) continue;
    Object.defineProperty(tx, key, {
      ...Object.getOwnPropertyDescriptor(txCtx, key),
      enumerable: false,
    });
  }
  return tx;
}

const withInvalidated = sharedGetter('invalidated', (isClosed: () => boolean) => isClosed());

export async function withTransaction<R>(
  runtime: ConnectionProvider,
  fn: (tx: TransactionContext) => PromiseLike<R>,
  options?: RuntimeTransactionOptions,
  parent?: ActivityParent,
): Promise<R> {
  validateTransactionTimeout(options?.timeout);
  const connection = await runtime.connection(
    parent === undefined ? undefined : { activityParent: parent },
  );
  const state: ConnectionState = { clean: true, reason: undefined };
  try {
    return await runTransactionOn(connection, fn, options, state);
  } finally {
    if (!state.clean) {
      await connection.destroy(state.reason).catch(() => undefined);
    } else if (wasRefusedBeforeBegin(connection)) {
      await connection.release().catch(() => undefined);
    } else {
      await connection.release();
    }
  }
}

async function runTransactionOn<R>(
  connection: Pick<RuntimeConnection, 'transaction'> & Partial<TransactionStartTarget>,
  fn: (tx: TransactionContext) => PromiseLike<R>,
  options: RuntimeTransactionOptions | undefined,
  state: ConnectionState,
): Promise<R> {
  validateTransactionTimeout(options?.timeout);
  let transaction: RuntimeTransaction;
  try {
    transaction = await connection.transaction(options);
  } catch (error) {
    if (!wasRefusedBeforeBegin(connection)) {
      state.clean = false;
      state.reason = error;
    }
    throw error;
  }

  try {
    return await runAndSettleTransaction(transaction, fn);
  } catch (error) {
    const settlement = settlementOf(transaction);
    if (settlement?.committed !== true && settlement?.rolledBack !== true) {
      state.clean = false;
      state.reason = error;
    }
    throw error;
  }
}

function savepointOn(transaction: OpenTransaction): ActivityRoute['transaction'] {
  return async (parent, fn, options) => {
    if (options !== undefined) throw savepointOptionsUnsupportedError(options);
    return runInSavepoint(() => transaction.transactionBeneath(parent), fn);
  };
}

async function runInSavepoint<R>(
  open: () => Promise<RuntimeTransaction>,
  fn: (tx: TransactionContext) => PromiseLike<R>,
): Promise<R> {
  const savepoint = await open();
  try {
    return await runAndSettleTransaction(savepoint, fn);
  } catch (error) {
    if (savepoint.signal.aborted && error === savepoint.signal.reason) {
      await savepoint.rollback().catch(() => undefined);
    }
    throw error;
  }
}

function guardedTransactionContext(
  transaction: RuntimeTransaction,
  isClosed: () => boolean,
): TransactionContext &
  PreparedStatementQueryTarget &
  PreparedStatementExecuteTarget &
  ActivitySourceTarget {
  function guardedQueryable(
    target: RuntimeScope,
  ): RuntimeScope & PreparedStatementQueryTarget & PreparedStatementExecuteTarget {
    const members: RuntimeScope = {
      query<Row>(
        plan: (SqlExecutionPlan<unknown> | SqlQueryPlan<unknown>) & { readonly _row?: Row },
        options?: RuntimeExecuteOptions,
      ): AsyncIterableResult<Row> {
        return new AsyncIterableResult(
          new TransactionRows(isClosed, () => target.query<Row>(plan, options)),
        );
      },
      async execute(
        plan: SqlExecutionPlan<unknown> | SqlQueryPlan<unknown>,
        options?: RuntimeExecuteOptions,
      ): Promise<SqlStatementStats> {
        if (isClosed()) throw transactionClosedError();
        return target.execute(plan, options);
      },
    };
    const queryPrepared = <Params, Row>(
      ps: PreparedStatement<Params, Row>,
      params: Params,
      options?: RuntimeExecuteOptions,
    ): AsyncIterableResult<Row> =>
      new AsyncIterableResult(
        new TransactionRows(isClosed, () => runPreparedQuery(target, ps, params, options)),
      );
    const executePrepared = async <Params>(
      ps: PreparedExecution<Params>,
      params: Params,
      options?: RuntimeExecuteOptions,
    ): Promise<SqlStatementStats> => {
      if (isClosed()) throw transactionClosedError();
      return runPreparedExecute(target, ps, params, options);
    };
    // Assigned and not written in the literal, as in `activityHandle`.
    const guarded = blindCast<
      Writable<RuntimeScope & PreparedStatementQueryTarget & PreparedStatementExecuteTarget>,
      'the members it lacks are assigned next'
    >(members);
    guarded[preparedStatementQuery] = queryPrepared;
    guarded[preparedStatementExecute] = executePrepared;
    return guarded;
  }

  function guardedSource(target: RuntimeScope): ActivitySource {
    return {
      async startActivity<K extends ClientActivityKind>(
        activity: StartActivity<K>,
      ): Promise<ActivityHandle<K>> {
        if (isClosed()) throw transactionClosedError();
        return guardedHandle(await startActivityOn(target, activity));
      },
      planContentHash(plan: HashablePlan): Promise<string> {
        return planContentHashOn(target, plan);
      },
    };
  }

  function guardedHandle<K extends ClientActivityKind>(
    handle: ActivityHandle<K>,
  ): ActivityHandle<K> & PreparedStatementQueryTarget & PreparedStatementExecuteTarget {
    const source = guardedSource(handle);
    const queryable = guardedQueryable(handle);
    const members: Omit<ActivityHandle<K>, typeof activitySource> = {
      startActivity: source.startActivity,
      planContentHash: source.planContentHash,
      query: queryable.query,
      execute: queryable.execute,
      activity: handle.activity,
      intercepted: handle.intercepted,
      inTransaction: () => handle.inTransaction(),
      async transaction(fn, options) {
        if (isClosed()) throw transactionClosedError();
        return handle.transaction(fn, options);
      },
      end: (end) => handle.end(end),
    };
    const guarded = blindCast<
      Writable<ActivityHandle<K> & PreparedStatementQueryTarget & PreparedStatementExecuteTarget>,
      'the members it lacks are assigned next'
    >(members);
    guarded[activitySource] = source;
    guarded[preparedStatementQuery] = queryable[preparedStatementQuery];
    guarded[preparedStatementExecute] = queryable[preparedStatementExecute];
    return guarded;
  }

  return withInvalidated(
    {
      ...guardedQueryable(transaction),
      [activitySource]: guardedSource(transaction),
      async transaction<R>(fn: (tx: TransactionContext) => PromiseLike<R>): Promise<R> {
        if (isClosed()) throw transactionClosedError();
        const settlement = settlementOf(transaction);
        return runInSavepoint(
          () => settlement?.openSavepointEndedByCallback?.() ?? transaction.transaction(),
          fn,
        );
      },
    },
    isClosed,
  );
}

async function runAndSettleTransaction<R>(
  transaction: RuntimeTransaction,
  fn: (tx: TransactionContext) => PromiseLike<R>,
): Promise<R> {
  let invalidated = false;
  const signal = transaction.signal;
  let rejectAbort = (_reason: unknown) => {};
  const aborted = new Promise<never>((_, reject) => {
    rejectAbort = reject;
  });
  void aborted.catch(() => undefined);
  const onAbort = () => {
    invalidated = true;
    rejectAbort(signal.reason);
  };
  signal.addEventListener('abort', onAbort, { once: true });
  if (signal.aborted) onAbort();

  const settlement = settlementOf(transaction);
  const txContext = guardedTransactionContext(
    transaction,
    () => invalidated || settlement?.closed === true,
  );

  let commitRequested = false;
  try {
    signal.throwIfAborted();
    const result = await Promise.race([Promise.resolve(fn(txContext)), aborted]);
    invalidated = true;
    commitRequested = true;
    await transaction.commit();
    return result;
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    if (!commitRequested) {
      const selected = error;
      invalidated = true;
      try {
        await transaction.rollback();
      } catch (rollbackError) {
        if (settlement?.rolledBack === true) {
          settlement.logDroppedError(rollbackError);
          throw selected;
        }
        await settlement?.abandon();
        const wrapped = runtimeError(
          'RUNTIME.TRANSACTION_ROLLBACK_FAILED',
          'Transaction rollback failed after callback error',
          { rollbackError },
        );
        wrapped.cause = selected;
        throw wrapped;
      }
      throw selected;
    }
    if (settlement?.committed === true) throw error;
    try {
      await transaction.rollback();
    } catch (rollbackError) {
      if (settlement?.rolledBack === true) settlement.logDroppedError(rollbackError);
      else await settlement?.abandon();
    }
    const wrapped = runtimeError(
      'RUNTIME.TRANSACTION_COMMIT_FAILED',
      `Transaction commit failed: ${error instanceof Error ? error.message : String(error)}`,
      { commitError: error },
    );
    wrapped.cause = error;
    throw wrapped;
  } finally {
    invalidated = true;
    signal.removeEventListener('abort', onAbort);
  }
}
