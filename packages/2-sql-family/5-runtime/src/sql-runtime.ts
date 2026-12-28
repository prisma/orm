import type { Contract } from '@internal/contract/types';
import {
  type ActivityChild,
  type ActivityContextFields,
  type ActivityParent,
  type AsyncIterableResult,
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
  startClientActivity,
  startTransactionActivity,
  streamStatement,
  type TransactionActivityRun,
} from '@internal/framework-components/runtime';
import type { SqlStorage } from '@internal/sql-contract/types';
import { SqlConnectionError } from '@internal/sql-errors';
import type {
  Adapter,
  AnyQueryAst,
  BufferedQueryRows,
  Codec,
  ContractCodecRegistry,
  ContractSignatureReadResult,
  LoweredStatement,
  PreparedStatementHandle,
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
import type { PreparedExecuteRequest } from '@internal/sql-relational-core/family-wiring';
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
import { isThenable } from '@internal/utils/promise';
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
import { BufferedRowsResult } from './buffered-rows-result';
import {
  awaitRowValues,
  buildDecodeContext,
  type DecodeContext,
  type ListDecoder,
  recordDecoder,
  sqlNativeArrayListDecoder,
  valuesDecoder,
} from './codecs/decoding';
import {
  deriveParamMetadata,
  encodeParams,
  encodeParamsMaybeAsync,
  resolveParamCodecs,
} from './codecs/encoding';
import { validateCodecRegistryCompleteness } from './codecs/validation';
import { runtimeLog } from './console-log';
import { computeSqlContentHash } from './content-hash';
import { computeSqlFingerprint } from './fingerprint';
import { InFlightOperations } from './in-flight-operations';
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
  type TransactionRuntime,
  transactionClosedError,
} from './runtime-transaction';
import type { ExecutionContext } from './sql-context';
import { SqlFamilyAdapter } from './sql-family-adapter';
import { warnOfCapabilitiesNotProvided } from './stack-capabilities';
import { validateTransactionTimeout } from './transaction-deadline';
import {
  createTransactionStart,
  settlementOf,
  type TransactionStartTarget,
  transactionStart,
  wasRefusedBeforeBegin,
} from './transaction-state';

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
  transaction(options?: RuntimeTransactionOptions): Promise<RuntimeTransaction>;
  /**
   * Returns the connection to the pool for reuse. Only call this when the connection is known to be in a clean state. If a transaction commit/rollback failed or the connection is otherwise suspect, call `destroy(reason)` instead.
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
  // Ends the open-transaction record of the transaction most recently begun on each connection.
  readonly #transactionWorkOn = new WeakMap<SqlQueryable, () => void | Promise<void>>();
  #openActivityHandles = 0;
  #refusing = false;
  readonly #preparedStatementHandles = new WeakMap<object, PreparedStatementHandle>();
  readonly #preparedParamCodecs = new WeakMap<object, readonly (Codec | undefined)[]>();
  // Decided once when the runtime is created: a transaction keeps its finished statements to finalize them only when some middleware implements activityFinalized.
  readonly #holdFinishedChildren: boolean;
  readonly #hasBeforeEncode: boolean;
  readonly #hasMiddleware: boolean;
  // Each transaction and savepoint this runtime began, keyed by its driver transaction, and each open transaction keyed by its connection until its commit() or rollback() is called. A statement sent on any of them is the transaction's child. The statement looks its transaction up when it starts and checks it again just before it reaches the driver, so it is refused if the transaction closed in between.
  readonly #transactions = new WeakMap<SqlQueryable, OpenTransaction>();
  readonly #startingTransactions = new WeakSet<SqlConnection>();
  readonly #transactionRuntime: TransactionRuntime = {
    route: (driverTx, transaction) =>
      this.queryableRoute(driverTx, 'transaction', () => transaction.activity, {
        transaction: savepointOn(transaction),
        runtimeWork: false,
      }),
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
    register: (queryable, transaction) => {
      this.#transactions.set(queryable, transaction);
    },
    unregister: (queryable, transaction) => {
      if (this.#transactions.get(queryable) === transaction) this.#transactions.delete(queryable);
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
    this.#holdFinishedChildren = this.middleware.some((mw) => mw.activityFinalized !== undefined);
    this.#hasBeforeEncode = this.middleware.some((mw) => mw.beforeEncode !== undefined);
    this.#hasMiddleware = this.middleware.length > 0;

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

  readonly [activitySource]: ActivitySource = Object.assign(
    {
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
    },
    {
      [Symbol.for('@internal/sql-runtime/unobserved-activity-source')]: () =>
        this.middleware.length === 0,
    },
  );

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
          transaction: (start) => this.ea_beginTransactionOn(connection, owner, parent, start),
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
    const source: ActivitySource = {
      startActivity: <Nested extends ClientActivityKind>(
        activity: StartActivity<Nested>,
      ): Promise<ActivityHandle<Nested>> => {
        try {
          run.assertAcceptsChildren();
        } catch (error) {
          return Promise.reject(error);
        }
        return this.ea_startActivityOnRoute(route, activity, run);
      },
      planContentHash: (plan: HashablePlan): Promise<string> =>
        this.ea_planContentHashFor(plan, route.scope, run),
    };
    const handle: ActivityHandle<K> &
      PreparedStatementQueryTarget &
      PreparedStatementExecuteTarget = {
      [activitySource]: source,
      startActivity: source.startActivity,
      planContentHash: source.planContentHash,
      activity: run.activity,
      get intercepted() {
        return run.intercepted;
      },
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
      [preparedStatementQuery]<Params, Row>(
        ps: PreparedStatement<Params, Row>,
        params: Params,
        options?: RuntimeExecuteOptions,
      ): AsyncIterableResult<Row> {
        return rowsBeneath(run, () =>
          route.preparedQuery<Params, Row>(
            blindCast<
              PreparedStatementImpl<Params, Row>,
              'prepared statements are created by this runtime implementation'
            >(ps),
            params,
            beneath(options),
          ),
        );
      },
      async [preparedStatementExecute]<Params>(
        ps: PreparedExecution<Params>,
        params: Params,
        options?: RuntimeExecuteOptions,
      ): Promise<SqlStatementStats> {
        run.assertAcceptsChildren();
        return route.preparedExecute<Params>(
          blindCast<
            PreparedExecutionImpl<Params>,
            'prepared statements are created by this runtime implementation'
          >(ps),
          params,
          beneath(options),
        );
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
    return handle;
  }

  /**
   * Returns a raw driver connection, after the contract signature check has finished through the driver; the check only logs, so a signature that cannot be read never stops the connection being taken; when the check's read fails with a connection error, this rejects with that error and takes no connection. Every connection the runtime or a subclass holds must come from here, so the check never waits for a connection its caller holds. SQL issued on it runs below the middleware/codec/telemetry pipeline. It carries its own lifecycle (`release`/`destroy`/`beginTransaction`); the caller owns disposal. It follows the runtime's close rule for connections: see {@link Runtime.close}. Pass the `activityParent` of the activity it is acquired for, so it is admitted after `close()` while that activity is open.
   */
  protected async ea_acquireRawConnection(
    options?: Pick<ActivityExecuteOptions, 'activityParent'>,
  ): Promise<SqlConnection> {
    const endOperation = this.beginOperation(this.driver, options);
    let connection: SqlConnection;
    try {
      await this.ensureSignatureChecked();
      connection = await this.driver.acquireConnection();
    } finally {
      endOperation();
    }
    // A transaction still open when its connection is released or destroyed can no longer settle, so close() stops waiting for it.
    const dispose = async (teardown: () => Promise<void>): Promise<void> => {
      try {
        await this.#inFlight.track(teardown);
      } finally {
        const ending = this.#transactionWorkOn.get(held)?.();
        if (ending !== undefined) await ending;
      }
    };
    const connectionQueryRows = connection.queryRows;
    const held: SqlConnection = {
      query: (request) => this.trackRows(connection.query(request)),
      ...ifDefined(
        'queryRows',
        connectionQueryRows !== undefined
          ? (request: SqlExecuteRequest) =>
              this.#inFlight.track(() => connectionQueryRows.call(connection, request))
          : undefined,
      ),
      execute: (request) => this.#inFlight.track(() => connection.execute(request)),
      beginTransaction: (options) => connection.beginTransaction(options),
      ...ifDefined('explain', connection.explain?.bind(connection)),
      release: () => dispose(() => connection.release()),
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
    const endOperation = this.beginOperation(this.driver, { activityParent: parent });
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

  // Called synchronously when an operation enters the runtime; returns the callback that ends its in-flight record. Work on the driver is runtime-scope work and throws once refusal has begun, unless it belongs to an open activity, which was admitted when it started and keeps close() waiting until it ends. Work on any other queryable holds a connection, so it is never refused, but it is recorded, so the runtime counts as busy while it runs.
  private beginOperation(
    queryable: SqlQueryable,
    options?: Pick<ActivityExecuteOptions, 'activityParent'>,
  ): () => void {
    const admittedParent = options?.activityParent?.acceptsChildren() === true;
    if (queryable === this.driver && this.#refusing && !admittedParent) {
      throw runtimeClosedError();
    }
    return this.#inFlight.begin();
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

  private async *streamDecodedRows<Row>(
    run: SqlStatementActivityRun,
    exec: SqlExecutionPlan,
    createDecodeContext: () => DecodeContext,
    driverCall: () => AsyncIterable<Record<string, unknown>>,
    codecCtx: SqlCodecCallContext,
    transaction: OpenTransaction | undefined,
    onDriverAnswered: () => void,
  ): AsyncGenerator<Row, void, unknown> {
    const decodeCtx = createDecodeContext();
    const decodeRow = recordDecoder(decodeCtx, codecCtx, this.getListDecoder());
    transaction?.assertOpen();
    await this.setupDriverExecution(exec);

    const startedAt = Date.now();
    let telemetryOutcome: TelemetryOutcome | null = null;
    let fromDriver = false;

    try {
      const stream = run.runQuery(exec, () => {
        transaction?.assertOpen();
        fromDriver = true;
        return driverCall();
      });

      // Manually drive the driver's async iterator so the between-row
      // abort check fires *before* requesting the next row. With a
      // `for await...of` loop the runtime would await `iterator.next()`
      // first, leaving a window where one extra row is pulled through
      // the driver after the signal aborted.
      const iterator = stream[Symbol.asyncIterator]();
      let answered = false;
      try {
        while (true) {
          checkAborted(codecCtx, 'stream');
          const next = answered
            ? await iterator.next()
            : await iterator.next().finally(onDriverAnswered);
          answered = true;
          if (next.done) break;
          const row = fromDriver
            ? next.value
            : await awaitRowValues(next.value, decodeCtx, codecCtx);
          const decoded = decodeRow(row);
          const decodedRow = isThenable(decoded) ? await decoded : decoded;
          yield blindCast<Row, 'decoded SQL rows match the query plan result type'>(decodedRow);
        }
      } finally {
        // Best-effort iterator cleanup so the driver can release its
        // resources whether the stream finished normally, threw, or was
        // abandoned by the consumer.
        await iterator.return?.();
      }

      telemetryOutcome = 'success';
    } catch (error) {
      telemetryOutcome = 'runtime-error';
      throw error;
    } finally {
      if (telemetryOutcome !== null) {
        this.recordTelemetry(exec, telemetryOutcome, Date.now() - startedAt);
      }
    }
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
      let paramsToEncode = plan.params;
      if (this.#hasBeforeEncode) {
        const mutator: SqlRuntimeParamRefMutator = createSqlParamRefMutator(plan);
        await run.beforeEncode(plan, mutator);
        paramsToEncode = mutator.currentParams();
      }
      return Object.freeze({
        ...plan,
        params: await encodeParams(
          { ...plan, params: paramsToEncode },
          codecCtx,
          this.contractCodecs,
        ),
      });
    }

    const compiled = await this.compilePlan(plan, run.ctx);
    const draft = this.lowerToDraft(compiled);
    if (!this.#hasBeforeEncode) {
      return this.encodeDraftParams(draft, codecCtx);
    }
    const mutator: SqlRuntimeParamRefMutator = createSqlParamRefMutator(draft);
    await run.beforeEncode(draft, mutator);
    const draftWithMutations: SqlExecutionPlan = Object.freeze({
      ...draft,
      params: mutator.currentParams(),
    });
    return this.encodeDraftParams(draftWithMutations, codecCtx);
  }

  private async decodeBufferedRows<Row>(
    buffered: BufferedQueryRows,
    decodeCtx: DecodeContext,
    codecCtx: SqlCodecCallContext,
  ): Promise<Row[]> {
    const rawRows = buffered.rows;
    const len = rawRows.length;
    if (len === 0) {
      checkAborted(codecCtx, 'stream');
      return [];
    }
    const out = new Array<Row>(len);
    if (buffered.kind === 'values') {
      const decodeRow = valuesDecoder(buffered.columns, decodeCtx, codecCtx, this.getListDecoder());
      let i = 0;
      for (const row of buffered.rows) {
        checkAborted(codecCtx, 'stream');
        const decoded = decodeRow(row);
        const decodedRow = isThenable(decoded) ? await decoded : decoded;
        out[i++] = blindCast<Row, 'decoded SQL rows match the query plan result type'>(decodedRow);
      }
      return out;
    }
    const decodeRow = recordDecoder(decodeCtx, codecCtx, this.getListDecoder());
    let i = 0;
    for (const row of buffered.rows) {
      checkAborted(codecCtx, 'stream');
      const decoded = decodeRow(row);
      const decodedRow = isThenable(decoded) ? await decoded : decoded;
      out[i++] = blindCast<Row, 'decoded SQL rows match the query plan result type'>(decodedRow);
    }
    return out;
  }

  private async readPlanRowsBuffered<Row>(
    plan: SqlExecutionPlan<unknown> | SqlQueryPlan<unknown>,
    queryable: SqlQueryable,
    queryRows: (request: SqlExecuteRequest) => Promise<BufferedQueryRows>,
    options: ActivityExecuteOptions | undefined,
  ): Promise<Row[]> {
    const endOperation = this.beginOperation(queryable, options);
    let slot: ReturnType<ActivityParent['adopt']> | undefined;
    let succeeded = false;
    try {
      const transaction = this.#transactions.get(queryable);
      const parent = this.parentOf(transaction, options);
      slot = parent?.adopt(NOOP_ACTIVITY_CHILD);
      const signal = options?.signal;
      const codecCtx: SqlCodecCallContext = signal === undefined ? {} : { signal };
      checkAborted(codecCtx, 'stream');
      let exec: SqlExecutionPlan;
      if (isExecutionPlan(plan)) {
        const encoded = await encodeParams(plan, codecCtx, this.contractCodecs);
        exec = Object.freeze({ ...plan, params: encoded });
      } else {
        const draft = this.lowerToDraft(plan);
        exec = await this.encodeDraftParams(draft, codecCtx);
      }

      transaction?.assertOpen();
      await this.setupDriverExecution(exec);

      const startedAt = Date.now();
      let telemetryOutcome: TelemetryOutcome = 'runtime-error';
      try {
        transaction?.assertOpen();
        checkAborted(codecCtx, 'stream');
        const buffered = await queryRows.call(queryable, { sql: exec.sql, params: exec.params });
        endOperation();
        const rows = await this.decodeBufferedRows<Row>(
          buffered,
          buildDecodeContext(exec.ast, this.contractCodecs),
          codecCtx,
        );
        telemetryOutcome = 'success';
        succeeded = true;
        return rows;
      } finally {
        this.recordTelemetry(exec, telemetryOutcome, Date.now() - startedAt);
      }
    } catch (error) {
      slot?.statementFailed();
      throw error;
    } finally {
      endOperation();
      if (slot !== undefined) {
        await slot.ended({ outcome: succeeded ? 'committed' : 'unknown' });
      }
    }
  }

  /** Query rows against a caller-supplied queryable through the shared preparation pipeline. A held connection must come from {@link ea_acquireRawConnection}. */
  protected ea_queryAgainstQueryable<Row>(
    plan: SqlExecutionPlan<unknown> | SqlQueryPlan<unknown>,
    queryable: SqlQueryable,
    options?: ActivityExecuteOptions,
  ): AsyncIterableResult<Row> {
    this.ensureCodecRegistryValidated();

    const self = this;
    const createGenerator = async function* (): AsyncGenerator<Row, void, unknown> {
      const { codecCtx, contextFields } = self.createQueryContexts(options);
      const endOperation = self.beginOperation(queryable, options);
      const transaction = self.#transactions.get(queryable);
      try {
        yield* streamStatement(
          {
            middleware: self.middleware,
            plan,
            context: contextFields,
            parent: self.parentOf(transaction, options),
          },
          async function* (run: SqlStatementActivityRun): AsyncGenerator<Row, void, unknown> {
            const exec = await self.prepareOperation(plan, codecCtx, run);
            yield* self.streamDecodedRows<Row>(
              run,
              exec,
              () => buildDecodeContext(exec.ast, self.contractCodecs),
              () =>
                queryable.query<Record<string, unknown>>({ sql: exec.sql, params: exec.params }),
              codecCtx,
              transaction,
              endOperation,
            );
          },
        );
      } finally {
        endOperation();
      }
    };

    const queryRows = !this.#hasMiddleware ? queryable.queryRows : undefined;
    const readAll =
      queryRows !== undefined
        ? () => this.readPlanRowsBuffered<Row>(plan, queryable, queryRows, options)
        : undefined;

    return new BufferedRowsResult(createGenerator, readAll);
  }

  /** Execute statistics against a caller-supplied queryable through the shared preparation pipeline. A held connection must come from {@link ea_acquireRawConnection}. */
  protected async ea_executeStatisticsAgainstQueryable(
    plan: SqlExecutionPlan<unknown> | SqlQueryPlan<unknown>,
    queryable: SqlQueryable,
    options?: ActivityExecuteOptions,
  ): Promise<SqlStatementStats> {
    const endOperation = this.beginOperation(queryable, options);
    try {
      return await this.executeStatisticsInFlight(plan, queryable, options);
    } finally {
      endOperation();
    }
  }

  private async executeStatisticsInFlight(
    plan: SqlExecutionPlan<unknown> | SqlQueryPlan<unknown>,
    queryable: SqlQueryable,
    options: ActivityExecuteOptions | undefined,
  ): Promise<SqlStatementStats> {
    this.ensureCodecRegistryValidated();

    const { codecCtx, contextFields } = this.createQueryContexts(options);
    return this.executeOn(queryable, options, plan, contextFields, async (run, transaction) => {
      const exec = await this.prepareOperation(plan, codecCtx, run);
      return this.executeEncodedPlan(run, exec, transaction, codecCtx, () =>
        queryable.execute({ sql: exec.sql, params: exec.params }),
      );
    });
  }

  private executeOn(
    queryable: SqlQueryable,
    options: ActivityExecuteOptions | undefined,
    plan: QueryPlan,
    context: ActivityContextFields<SqlMiddlewareContext>,
    body: (
      run: SqlStatementActivityRun,
      transaction: OpenTransaction | undefined,
    ) => Promise<SqlStatementStats>,
  ): Promise<SqlStatementStats> {
    const transaction = this.#transactions.get(queryable);
    return executeStatement(
      { middleware: this.middleware, plan, context, parent: this.parentOf(transaction, options) },
      (run) => body(run, transaction),
    );
  }

  private async executeEncodedPlan(
    run: SqlStatementActivityRun,
    exec: SqlExecutionPlan,
    transaction: OpenTransaction | undefined,
    codecCtx: SqlCodecCallContext,
    driverCall: () => Promise<SqlStatementStats>,
  ): Promise<SqlStatementStats> {
    transaction?.assertOpen();
    await this.setupDriverExecution(exec);
    checkAborted(codecCtx, 'stream');

    const startedAt = Date.now();
    let telemetryOutcome: TelemetryOutcome = 'success';
    try {
      return await run.runExecute(exec, () => {
        transaction?.assertOpen();
        return driverCall();
      });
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

  private async readPreparedRowsBuffered<P, Row>(
    ps: PreparedStatementImpl<P, Row>,
    userParams: unknown,
    queryable: SqlQueryable,
    queryRows: (request: SqlExecuteRequest) => Promise<BufferedQueryRows>,
    options: ActivityExecuteOptions | undefined,
  ): Promise<Row[]> {
    const endOperation = this.beginOperation(queryable, options);
    let slot: ReturnType<ActivityParent['adopt']> | undefined;
    let succeeded = false;
    try {
      const transaction = this.#transactions.get(queryable);
      const parent = this.parentOf(transaction, options);
      slot = parent?.adopt(NOOP_ACTIVITY_CHILD);
      const signal = options?.signal;
      const codecCtx: SqlCodecCallContext = signal === undefined ? {} : { signal };
      checkAborted(codecCtx, 'stream');
      const valuesToEncode = resolvePreparedSlotValues(ps, userParams);
      const encodedMaybe = encodeParamsMaybeAsync(
        valuesToEncode,
        ps.paramMetadata,
        codecCtx,
        this.contractCodecs,
        this.preparedParamCodecsFor(ps),
      );
      const encodedParams = isThenable(encodedMaybe) ? await encodedMaybe : encodedMaybe;
      const exec: SqlExecutionPlan = {
        sql: ps.sql,
        params: encodedParams,
        ast: ps.ast,
        meta: ps.meta,
      };
      const request: PreparedExecuteRequest = {
        sql: ps.sql,
        params: encodedParams,
        preparedStatementHandle: this.preparedHandleFor(ps),
      };

      transaction?.assertOpen();
      await this.setupDriverExecution(exec);

      const startedAt = Date.now();
      let telemetryOutcome: TelemetryOutcome = 'runtime-error';
      try {
        transaction?.assertOpen();
        checkAborted(codecCtx, 'stream');
        const buffered = await queryRows.call(queryable, request);
        endOperation();
        const rows = await this.decodeBufferedRows<Row>(buffered, ps.decodeContext, codecCtx);
        telemetryOutcome = 'success';
        succeeded = true;
        return rows;
      } finally {
        this.recordTelemetry(exec, telemetryOutcome, Date.now() - startedAt);
      }
    } catch (error) {
      slot?.statementFailed();
      throw error;
    } finally {
      endOperation();
      if (slot !== undefined) {
        await slot.ended({ outcome: succeeded ? 'committed' : 'unknown' });
      }
    }
  }

  /** Query prepared rows against a caller-supplied queryable through the full pipeline. A held connection must come from {@link ea_acquireRawConnection}. */
  protected ea_runPreparedQueryAgainstQueryable<P, Row>(
    ps: PreparedStatementImpl<P, Row>,
    userParams: unknown,
    queryable: SqlQueryable,
    options?: ActivityExecuteOptions,
  ): AsyncIterableResult<Row> {
    this.ensureCodecRegistryValidated();

    const self = this;
    const createGenerator = async function* (): AsyncGenerator<Row, void, unknown> {
      const { codecCtx, contextFields } = self.createQueryContexts(options);
      const endOperation = self.beginOperation(queryable, options);
      const transaction = self.#transactions.get(queryable);
      try {
        yield* streamStatement(
          {
            middleware: self.middleware,
            plan: ps,
            context: contextFields,
            parent: self.parentOf(transaction, options),
          },
          (run: SqlStatementActivityRun) =>
            self.streamPreparedRows<P, Row>(
              run,
              ps,
              userParams,
              queryable,
              transaction,
              codecCtx,
              endOperation,
            ),
        );
      } finally {
        endOperation();
      }
    };

    const queryRows = !this.#hasMiddleware ? queryable.queryRows : undefined;
    const readAll =
      queryRows !== undefined
        ? () => this.readPreparedRowsBuffered<P, Row>(ps, userParams, queryable, queryRows, options)
        : undefined;

    return new BufferedRowsResult(createGenerator, readAll);
  }

  private preparedHandleFor(ps: object): PreparedStatementHandle {
    let handle = this.#preparedStatementHandles.get(ps);
    if (handle === undefined) {
      let stored: unknown;
      handle = {
        get: () => stored,
        set: (value) => {
          stored = value;
        },
      };
      this.#preparedStatementHandles.set(ps, handle);
    }
    return handle;
  }

  private preparedParamCodecsFor(ps: LoweredPreparedStatement): readonly (Codec | undefined)[] {
    let codecs = this.#preparedParamCodecs.get(ps);
    if (codecs === undefined) {
      codecs = resolveParamCodecs(ps.paramMetadata, this.contractCodecs);
      this.#preparedParamCodecs.set(ps, codecs);
    }
    return codecs;
  }

  private async *streamPreparedRows<P, Row>(
    run: SqlStatementActivityRun,
    ps: PreparedStatementImpl<P, Row>,
    userParams: unknown,
    queryable: SqlQueryable,
    transaction: OpenTransaction | undefined,
    codecCtx: SqlCodecCallContext,
    onDriverAnswered: () => void,
  ): AsyncGenerator<Row, void, unknown> {
    checkAborted(codecCtx, 'stream');

    let valuesToEncode: readonly unknown[] = resolvePreparedSlotValues(ps, userParams);
    if (this.#hasBeforeEncode) {
      const preEncodeExec: SqlExecutionPlan = {
        sql: ps.sql,
        params: valuesToEncode,
        ast: ps.ast,
        meta: ps.meta,
      };
      const mutator: SqlRuntimeParamRefMutator = createSqlParamRefMutator(preEncodeExec);
      await run.beforeEncode(preEncodeExec, mutator);
      valuesToEncode = mutator.currentParams();
    }

    const encodedMaybe = encodeParamsMaybeAsync(
      valuesToEncode,
      ps.paramMetadata,
      codecCtx,
      this.contractCodecs,
      this.preparedParamCodecsFor(ps),
    );
    const encodedParams = isThenable(encodedMaybe) ? await encodedMaybe : encodedMaybe;
    const exec: SqlExecutionPlan = {
      sql: ps.sql,
      params: encodedParams,
      ast: ps.ast,
      meta: ps.meta,
    };

    const request: PreparedExecuteRequest = {
      sql: exec.sql,
      params: exec.params,
      preparedStatementHandle: this.preparedHandleFor(ps),
    };

    yield* this.streamDecodedRows<Row>(
      run,
      exec,
      () => ps.decodeContext,
      () => queryable.query<Record<string, unknown>>(request),
      codecCtx,
      transaction,
      onDriverAnswered,
    );
  }

  /** Execute a prepared statement's statistics against a caller-supplied queryable through the full pipeline. A held connection must come from {@link ea_acquireRawConnection}. */
  protected async ea_runPreparedExecuteAgainstQueryable<P>(
    ps: PreparedExecutionImpl<P>,
    userParams: unknown,
    queryable: SqlQueryable,
    options?: ActivityExecuteOptions,
  ): Promise<SqlStatementStats> {
    const endOperation = this.beginOperation(queryable, options);
    try {
      return await this.runPreparedExecuteInFlight(ps, userParams, queryable, options);
    } finally {
      endOperation();
    }
  }

  private async runPreparedExecuteInFlight<P>(
    ps: PreparedExecutionImpl<P>,
    userParams: unknown,
    queryable: SqlQueryable,
    options: ActivityExecuteOptions | undefined,
  ): Promise<SqlStatementStats> {
    this.ensureCodecRegistryValidated();

    const { codecCtx, contextFields } = this.createQueryContexts(options);
    return this.executeOn(queryable, options, ps, contextFields, (run, transaction) =>
      this.executePrepared(run, ps, userParams, queryable, transaction, codecCtx),
    );
  }

  private async executePrepared<P>(
    run: SqlStatementActivityRun,
    ps: PreparedExecutionImpl<P>,
    userParams: unknown,
    queryable: SqlQueryable,
    transaction: OpenTransaction | undefined,
    codecCtx: SqlCodecCallContext,
  ): Promise<SqlStatementStats> {
    checkAborted(codecCtx, 'stream');

    let valuesToEncode: readonly unknown[] = resolvePreparedSlotValues(ps, userParams);
    if (this.#hasBeforeEncode) {
      const preEncodeExec: SqlExecutionPlan = {
        sql: ps.sql,
        params: valuesToEncode,
        ast: ps.ast,
        meta: ps.meta,
      };
      const mutator: SqlRuntimeParamRefMutator = createSqlParamRefMutator(preEncodeExec);
      await run.beforeEncode(preEncodeExec, mutator);
      valuesToEncode = mutator.currentParams();
    }

    const encodedMaybe = encodeParamsMaybeAsync(
      valuesToEncode,
      ps.paramMetadata,
      codecCtx,
      this.contractCodecs,
      this.preparedParamCodecsFor(ps),
    );
    const encodedParams = isThenable(encodedMaybe) ? await encodedMaybe : encodedMaybe;
    const exec: SqlExecutionPlan = {
      sql: ps.sql,
      params: encodedParams,
      ast: ps.ast,
      meta: ps.meta,
    };
    const request: PreparedExecuteRequest = {
      sql: exec.sql,
      params: exec.params,
      preparedStatementHandle: this.preparedHandleFor(ps),
    };

    return this.executeEncodedPlan(run, exec, transaction, codecCtx, () =>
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
   * Begins a transaction on `connection`, which `owner` wraps, as a transaction activity. When the transaction's `activityStarted` hooks refuse the start, no `BEGIN` is sent, `owner` is recorded as clean, and `withTransaction` releases it; after any other start failure it destroys it. The transaction's `activityStarted` hooks run before `BEGIN`. Every statement sent on the transaction, or on `connection`, from the end of `BEGIN` until `commit()` or `rollback()` is called is the transaction's child, and is finalized when the transaction ends, with its outcome. Once `commit()` or `rollback()` is called, a statement sent on the transaction is refused when it starts, and one started earlier that has not reached the driver yet is refused with `RUNTIME.TRANSACTION_CLOSED`, so neither runs after the `COMMIT` or `ROLLBACK`. `commit()` and `rollback()` resolve after every finalization hook has run. A subclass begins its transactions here, on a connection from {@link ea_acquireRawConnection}.
   */
  protected async ea_beginTransactionOn(
    connection: SqlConnection,
    owner: TransactionStartTarget,
    parent: ActivityParent | undefined,
    options?: RuntimeTransactionOptions,
  ): Promise<RuntimeTransaction> {
    owner[transactionStart].refusedBeforeBegin = true;
    const timeout = validateTransactionTimeout(options?.timeout);
    const { timeout: _timeout, ...driverOptions } = options ?? {};
    owner[transactionStart].refusedBeforeBegin = false;
    const endTransactionWork = this.#openTransactionWork.begin();
    this.#transactionWorkOn.set(connection, endTransactionWork);
    this.#startingTransactions.add(connection);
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
    let driverTx: SqlTransaction;
    try {
      driverTx = await connection.beginTransaction(
        options === undefined ? undefined : driverOptions,
      );
    } catch (error) {
      endTransactionWork();
      this.#startingTransactions.delete(connection);
      await activity.end({ by: 'rollback', outcome: 'failed', commitAttempted: false });
      throw error;
    }
    const transaction = new OuterTransaction(
      this.#transactionRuntime,
      connection,
      driverTx,
      activity,
      endTransactionWork,
      timeout,
    );
    this.#startingTransactions.delete(connection);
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

// Rows of a handle's statement, refused at the first read when the handle no longer accepts children, before the route takes a connection or session.
function noWork(): void {}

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

const NOOP_ACTIVITY_CHILD: ActivityChild = {
  finalize: () => Promise.resolve(),
};

function rowsBeneath<Row>(
  run: ClientActivityRun<ClientActivityKind, SqlMiddlewareContext>,
  rows: () => AsyncIterableResult<Row>,
): AsyncIterableResult<Row> {
  return new BufferedRowsResult(
    () => new RowsBeneath(run, rows),
    async () => {
      run.assertAcceptsChildren();
      return rows().toArray();
    },
  );
}

/** The rows of a statement started beneath `run`, checked against `run` on the first `next()`. It forwards to the statement's own iterator rather than adding an async generator, so each row costs no extra turn. */
class RowsBeneath<Row> implements AsyncGenerator<Row, void, unknown> {
  readonly #run: ClientActivityRun<ClientActivityKind, SqlMiddlewareContext>;
  readonly #rows: () => AsyncIterable<Row>;
  #inner: AsyncIterator<Row, void, unknown> | undefined;
  #done = false;

  constructor(
    run: ClientActivityRun<ClientActivityKind, SqlMiddlewareContext>,
    rows: () => AsyncIterable<Row>,
  ) {
    this.#run = run;
    this.#rows = rows;
  }

  next(): Promise<IteratorResult<Row, void>> {
    if (this.#done) return Promise.resolve({ done: true, value: undefined });
    if (this.#inner === undefined) {
      try {
        this.#run.assertAcceptsChildren();
        this.#inner = this.#rows()[Symbol.asyncIterator]();
      } catch (error) {
        this.#done = true;
        return Promise.reject(error);
      }
    }
    return this.#inner.next();
  }

  return(): Promise<IteratorResult<Row, void>> {
    const inner = this.#inner;
    this.#done = true;
    return inner?.return === undefined
      ? Promise.resolve({ done: true, value: undefined })
      : inner.return();
  }

  throw(error: unknown): Promise<IteratorResult<Row, void>> {
    const inner = this.#inner;
    if (inner?.throw === undefined) {
      this.#done = true;
      return Promise.reject(error);
    }
    return inner.throw(error);
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.return();
  }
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
 * Adds a client's members to the context `withTransaction` passes. The context is the prototype, not spread, so live accessors such as `invalidated` keep reading the transaction's state; spreading would copy their value once.
 */
export function withTransactionMembers<TMembers extends object>(
  txCtx: TransactionContext,
  members: TMembers,
): TransactionContext & TMembers {
  return Object.assign(castAs<TransactionContext>(Object.create(txCtx)), members);
}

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
  async function* guardedStream<Row>(
    open: () => AsyncIterable<Row>,
  ): AsyncGenerator<Row, void, unknown> {
    if (isClosed()) {
      throw transactionClosedError();
    }
    for await (const row of open()) {
      if (isClosed()) {
        throw transactionClosedError();
      }
      yield row;
      if (isClosed()) {
        throw transactionClosedError();
      }
    }
  }

  function guardedQueryable(
    target: RuntimeScope,
  ): RuntimeScope & PreparedStatementQueryTarget & PreparedStatementExecuteTarget {
    return {
      query<Row>(
        plan: (SqlExecutionPlan<unknown> | SqlQueryPlan<unknown>) & { readonly _row?: Row },
        options?: RuntimeExecuteOptions,
      ): AsyncIterableResult<Row> {
        const open = () => target.query<Row>(plan, options);
        return new BufferedRowsResult(
          () => guardedStream(open),
          async () => {
            if (isClosed()) throw transactionClosedError();
            const rows = await open().toArray();
            if (isClosed()) throw transactionClosedError();
            return rows;
          },
        );
      },
      async execute(
        plan: SqlExecutionPlan<unknown> | SqlQueryPlan<unknown>,
        options?: RuntimeExecuteOptions,
      ): Promise<SqlStatementStats> {
        if (isClosed()) throw transactionClosedError();
        return target.execute(plan, options);
      },
      [preparedStatementQuery]<Params, Row>(
        ps: PreparedStatement<Params, Row>,
        params: Params,
        options?: RuntimeExecuteOptions,
      ): AsyncIterableResult<Row> {
        const open = () => runPreparedQuery(target, ps, params, options);
        return new BufferedRowsResult(
          () => guardedStream(open),
          async () => {
            if (isClosed()) throw transactionClosedError();
            const rows = await open().toArray();
            if (isClosed()) throw transactionClosedError();
            return rows;
          },
        );
      },
      async [preparedStatementExecute]<Params>(
        ps: PreparedExecution<Params>,
        params: Params,
        options?: RuntimeExecuteOptions,
      ): Promise<SqlStatementStats> {
        if (isClosed()) throw transactionClosedError();
        return runPreparedExecute(target, ps, params, options);
      },
    };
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
    return {
      ...source,
      ...guardedQueryable(handle),
      [activitySource]: source,
      activity: handle.activity,
      get intercepted() {
        return handle.intercepted;
      },
      inTransaction: () => handle.inTransaction(),
      async transaction(fn, options) {
        if (isClosed()) throw transactionClosedError();
        return handle.transaction(fn, options);
      },
      end: (end) => handle.end(end),
    };
  }

  return {
    ...guardedQueryable(transaction),
    get invalidated() {
      return isClosed();
    },
    [activitySource]: guardedSource(transaction),
    async transaction<R>(fn: (tx: TransactionContext) => PromiseLike<R>): Promise<R> {
      if (isClosed()) throw transactionClosedError();
      return runInSavepoint(() => transaction.transaction(), fn);
    },
  };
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
