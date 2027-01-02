import type { CodecCallContext } from '@internal/framework-components/codec';
import {
  type ActivityContextFields,
  type ActivityParent,
  AsyncIterableResult,
  checkAborted,
  checkMiddlewareCompatibility,
  executeStatement,
  type QueryPlan,
  RuntimeCore,
  type RuntimeExecuteOptions,
  type RuntimeLog,
  type RuntimeMode,
  type RuntimeStatementStats,
  runtimeError,
  type StatementActivityRun,
  type StatementOptions,
  StatementRows,
  type StatementRowsRun,
  type StatementSteps,
  startTransactionActivity,
  type TransactionActivityRun,
} from '@internal/framework-components/runtime';
import type { MongoCodecTypesBase } from '@internal/mongo-contract';
import type {
  MongoAdapter,
  MongoDriver,
  MongoLoweredDraft,
  MongoTransaction,
} from '@internal/mongo-lowering';
import type {
  AnyMongoCommand,
  MongoCodecLookup,
  MongoExecutionContext,
  MongoQueryExecutor,
  MongoQueryPlan,
  MongoResultShape,
} from '@internal/mongo-query-ast/execution';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { type StructuredError, structuredError } from '@internal/utils/structured-error';
import { decodeMongoRow } from './codecs/decoding';
import { runtimeLog } from './console-log';
import { computeMongoContentHash } from './content-hash';
import type { MongoExecutionPlan } from './mongo-execution-plan';
import type { MongoMiddleware, MongoMiddlewareContext } from './mongo-middleware';
import { innerTransactionLeftOpenError, NestingLevel } from './mongo-nesting-level';
import {
  commitFailedError,
  createTransactionContext,
  type MongoRuntimeTransactionContext,
  type UncheckedTransactionContext,
} from './mongo-transaction-context';
import {
  createMongoParamRefMutator,
  type MongoParamRefMutator,
  type MongoRuntimeParamRefMutator,
} from './param-ref-mutator';
import { assertPagingValues } from './prepared/paging-values';
import { bindPlaceholders, buildPlaceholders, collectPlaceholders } from './prepared/placeholders';
import {
  createPreparedHandle,
  type MongoPreparedBridge,
  type MongoPreparedInternals,
  mongoPreparedExecute,
  mongoPreparedQuery,
} from './prepared/prepared-statement';
import type {
  MongoDeclaration,
  MongoParamsFromDeclaration,
  MongoPlaceholders,
  MongoPreparedFor,
} from './prepared/types';
import { statisticsCountField } from './statistics-count-field';

type MongoStatementActivityRun = StatementActivityRun<
  MongoExecutionPlan,
  MongoParamRefMutator,
  MongoMiddlewareContext
>;

type MongoStatementOptions = StatementOptions<
  MongoExecutionPlan,
  MongoParamRefMutator,
  MongoMiddlewareContext
>;

/** Where a statement is sent: on the runtime, or on one of its transactions. */
interface StatementRoute {
  readonly scope: 'runtime' | 'transaction';
  readonly parent: ActivityParent | undefined;
  /** Checks that the runtime or the transaction is still open, then sends the command. */
  send(exec: MongoExecutionPlan): AsyncIterable<Record<string, unknown>>;
}

/** An open transaction, or one opened inside it. They share the driver's transaction. */
interface OpenTransaction {
  readonly driverTransaction: MongoTransaction;
  readonly activity: TransactionActivityRun<MongoMiddlewareContext>;
  readonly level: NestingLevel;
}

function isUnknownRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalidStatisticsResult(commandKind: string, countField: string): Error {
  return runtimeError(
    'RUNTIME.MONGO_STATISTICS_RESULT_INVALID',
    `Mongo command '${commandKind}' did not return exactly one numeric '${countField}' result`,
    { commandKind, countField },
  );
}

function runtimeClosedError(): StructuredError {
  return structuredError('DRIVER.NOT_CONNECTED', 'Runtime is closed', {
    why: 'close() was called on this runtime, or on the client or connection that owns it. An await using scope calls close() when it ends.',
    fix: 'Await every query before close(). The usual cause is a query returned without await from an await using scope.',
  });
}

/**
 * Mongo runtime options.
 *
 * The runtime takes a {@link MongoExecutionContext} (built via `createMongoExecutionContext`), an adapter, and a driver, as the SQL runtime does. Codecs and the target come from the context. See ADR — Mongo result-shape as a structural plan field, § Codec registry: stack aggregation, not user threading.
 */
export interface MongoRuntimeOptions {
  readonly context: MongoExecutionContext;
  readonly adapter: MongoAdapter;
  readonly driver: MongoDriver<unknown>;
  readonly middleware?: readonly MongoMiddleware[];
  readonly mode?: RuntimeMode;
  /** Receives the runtime's events. Without it, warnings and errors go to the console and debug events are dropped. */
  readonly log?: RuntimeLog;
}

export interface MongoRuntime extends MongoQueryExecutor {
  /**
   * Query a `MongoQueryPlan` and return an async iterable of rows.
   *
   * The optional `options.signal` is threaded through
   * `lower → adapter.lower → resolveValue → codec.encode` so codec authors
   * who forward the signal to their underlying SDK get true cancellation
   * of in-flight network calls. The runtime additionally observes the
   * signal at two boundaries:
   *
   * - **Already-aborted at entry** — first `next()` throws
   *   `RUNTIME.ABORTED { phase: 'stream' }` before any work is done.
   *   (Inherited from `RuntimeCore.query`.)
   * - **Mid-encode abort** — surfaces as
   *   `RUNTIME.ABORTED { phase: 'encode' }` from inside `resolveValue`'s
   *   per-level `Promise.all` race.
   *
   * Mongo's read path decodes rows via `resultShape` (per ADR 209). The
   * same `CodecCallContext` is forwarded into each `codec.fromWire(wire, ctx)`
   * call, so async decoders that respect the signal get cancellation; the
   * runtime itself does not currently emit a `phase: 'decode'` envelope.
   */
  query<Row>(plan: MongoQueryPlan<Row>, options?: RuntimeExecuteOptions): AsyncIterableResult<Row>;
  execute(plan: MongoQueryPlan, options?: RuntimeExecuteOptions): Promise<RuntimeStatementStats>;
  /**
   * Builds a reusable prepared statement from a plan. The callback runs once with one placeholder per declared name, and the plan it returns is lowered once. Each run of the handle fills in the values, runs `beforeEncode`, encodes with the declared codecs and sends the command. Does no I/O.
   *
   * Refuses an unknown codec id with `RUNTIME.CODEC_DESCRIPTOR_MISSING`, a placeholder in a raw command with `RUNTIME.PREPARE_RAW_PLACEHOLDER`, a placeholder the declaration does not give with `RUNTIME.PREPARE_UNDECLARED_PARAM`, and a declared name the plan does not use with `RUNTIME.PREPARE_UNUSED_PARAM`.
   */
  prepare<
    D extends MongoDeclaration<CT>,
    Row,
    Command extends AnyMongoCommand,
    CT extends MongoCodecTypesBase = MongoCodecTypesBase,
  >(
    declaration: D,
    callback: (placeholders: MongoPlaceholders<D>) => MongoQueryPlan<Row, Command>,
  ): Promise<MongoPreparedFor<MongoParamsFromDeclaration<D, CT>, Row, Command>>;
  /**
   * Runs `fn` in a transaction. Commits when `fn` returns, and resolves with its result. When `fn` throws, nothing is stored and the call rejects with that error. `fn` runs once.
   *
   * A statement that fails after it was sent ends the transaction, also when `fn` catches the error. The call then rejects with `RUNTIME.TRANSACTION_COMMIT_FAILED`, whose `cause` has the code `DRIVER.TRANSACTION_ROLLED_BACK` when nothing was stored; with any other `cause` the transaction may have been stored.
   *
   * If a middleware's `activityEnded` hook throws for the transaction after the commit, the call rejects with the hook's error, although the transaction is stored.
   *
   * `tx.transaction(fn)` runs an inner transaction, which is a part of this one. Calling this method inside `fn` runs a second, independent transaction.
   */
  transaction<R>(fn: (tx: MongoRuntimeTransactionContext) => PromiseLike<R>): Promise<R>;
  /**
   * Refuses new work, waits for the transactions that are open to end, then closes the driver.
   *
   * It does not wait for a statement outside a transaction: one that is still pending when the driver closes fails with the driver's error. A transaction's callback, or a middleware hook of the transaction, that awaits `close()` never ends.
   */
  close(): Promise<void>;
}

class MongoRuntimeImpl
  extends RuntimeCore<MongoQueryPlan, MongoExecutionPlan, MongoMiddleware>
  implements MongoRuntime, MongoPreparedBridge
{
  readonly #adapter: MongoAdapter;
  readonly #driver: MongoDriver<unknown>;
  readonly #codecs: MongoCodecLookup;
  readonly #contextFields: ActivityContextFields<MongoMiddlewareContext>;
  readonly #runtimeRoute: StatementRoute;
  readonly #openTransactions = new Set<Promise<unknown>>();
  #closing: Promise<void> | undefined;

  constructor(options: MongoRuntimeOptions) {
    const middleware = options.middleware ?? [];
    for (const mw of middleware) {
      checkMiddlewareCompatibility(mw, 'mongo', options.context.contract.target);
    }

    const ctx: ActivityContextFields<MongoMiddlewareContext> = {
      contract: options.context.contract,
      mode: options.mode ?? 'strict',
      now: () => Date.now(),
      log: runtimeLog(options.log),
      // ctx is only invoked by operation-specific middleware runner with execs this runtime lowered;
      // the framework parameter type is the cross-family base.
      contentHash: (exec) =>
        computeMongoContentHash(
          blindCast<
            MongoExecutionPlan,
            'operation-specific middleware runner passes execs this runtime lowered'
          >(exec),
        ),
      scope: 'runtime',
    };

    super({ middleware, ctx });
    this.#contextFields = ctx;

    this.#adapter = options.adapter;
    this.#driver = options.driver;
    this.#codecs = options.context.codecs;
    this.#runtimeRoute = {
      scope: 'runtime',
      parent: undefined,
      send: (exec) => {
        this.#assertNotClosed();
        return this.#driver.execute(exec.command);
      },
    };
  }

  /* v8 ignore start -- RuntimeCore requires these methods, but only its own query() and execute() call them, and this class overrides both */
  protected override async lower(
    plan: MongoQueryPlan,
    ctx: CodecCallContext,
  ): Promise<MongoExecutionPlan> {
    return {
      command: await this.#adapter.lower(plan, ctx),
      meta: plan.meta,
      ...ifDefined('resultShape', plan.resultShape),
    };
  }

  protected override runDriver(exec: MongoExecutionPlan): AsyncIterable<Record<string, unknown>> {
    return this.#runtimeRoute.send(exec);
  }

  protected override runExecute(exec: MongoExecutionPlan): Promise<RuntimeStatementStats> {
    return this.#readDriverStatistics(this.#runtimeRoute, exec);
  }
  /* v8 ignore stop */

  #assertNotClosed(): void {
    if (this.#closing !== undefined) throw runtimeClosedError();
  }

  private createQueryContexts(
    route: StatementRoute,
    options: RuntimeExecuteOptions | undefined,
  ): {
    readonly codecCtx: CodecCallContext;
    readonly contextFields: ActivityContextFields<MongoMiddlewareContext>;
  } {
    const signal = options?.signal;
    const codecCtx: CodecCallContext = signal === undefined ? {} : { signal };
    const contextFields: ActivityContextFields<MongoMiddlewareContext> = {
      ...this.#contextFields,
      scope: route.scope,
      ...ifDefined('signal', signal),
    };
    return { codecCtx, contextFields };
  }

  private async prepareOperation(
    plan: MongoQueryPlan,
    codecCtx: CodecCallContext,
    run: MongoStatementActivityRun,
  ): Promise<MongoExecutionPlan> {
    checkAborted(codecCtx, 'stream');
    const compiled = await this.runBeforeCompile(plan);
    const draft = this.#adapter.structuralLower(compiled);
    return this.encodeDraft(draft, compiled.meta, compiled.resultShape, codecCtx, run);
  }

  private async encodeDraft(
    draft: MongoLoweredDraft,
    meta: MongoQueryPlan['meta'],
    resultShape: MongoResultShape | undefined,
    codecCtx: CodecCallContext,
    run: MongoStatementActivityRun,
  ): Promise<MongoExecutionPlan> {
    const mutator: MongoRuntimeParamRefMutator = createMongoParamRefMutator(draft);
    const draftExec: MongoExecutionPlan = {
      meta,
      ...ifDefined('resultShape', resultShape),
      command: blindCast<
        MongoExecutionPlan['command'],
        'MongoLoweredDraft held in command slot before parameter resolution'
      >(draft),
    };

    await run.beforeEncode(draftExec, mutator);

    const encodedDraft = mutator.currentDraft();
    assertPagingValues(encodedDraft);
    return {
      meta,
      ...ifDefined('resultShape', resultShape),
      command: await this.#adapter.resolveParams(encodedDraft, codecCtx),
    };
  }

  async prepare<
    D extends MongoDeclaration<CT>,
    Row,
    Command extends AnyMongoCommand,
    CT extends MongoCodecTypesBase = MongoCodecTypesBase,
  >(
    declaration: D,
    callback: (placeholders: MongoPlaceholders<D>) => MongoQueryPlan<Row, Command>,
  ): Promise<MongoPreparedFor<MongoParamsFromDeclaration<D, CT>, Row, Command>> {
    for (const spec of Object.values(declaration)) {
      const codecId = typeof spec === 'string' ? spec : spec.codecId;
      if (!this.#codecs.has(codecId)) {
        throw runtimeError(
          'RUNTIME.CODEC_DESCRIPTOR_MISSING',
          `No codec is registered for codecId '${codecId}', which a prepared statement declares.`,
          { codecId },
        );
      }
    }

    const declared = buildPlaceholders(declaration);
    const placeholders = blindCast<
      MongoPlaceholders<D>,
      'buildPlaceholders makes one placeholder per declared name with its codec id and nullability'
    >(declared);
    const compiled = await this.runBeforeCompile(callback(placeholders));
    const draft = this.#adapter.structuralLower(compiled);

    const used = collectPlaceholders(draft, declared);
    const usedNames = new Set(used.map((placeholder) => placeholder.name));
    const unused = Object.keys(declaration).filter((name) => !usedNames.has(name));
    if (unused.length > 0) {
      throw runtimeError(
        'RUNTIME.PREPARE_UNUSED_PARAM',
        `Prepared statement declaration includes parameter${unused.length === 1 ? '' : 's'} not referenced by the callback's plan: ${unused.join(', ')}`,
        { unused },
      );
    }

    return blindCast<
      MongoPreparedFor<MongoParamsFromDeclaration<D, CT>, Row, Command>,
      "the draft's command kind picks the handle, and MongoPreparedFor states that same choice from the plan's command type"
    >(
      createPreparedHandle({
        meta: compiled.meta,
        draft,
        placeholders: used,
        resultShape: compiled.resultShape,
      }),
    );
  }

  [mongoPreparedQuery]<Row>(
    statement: MongoPreparedInternals,
    params: unknown,
    options?: RuntimeExecuteOptions,
  ): AsyncIterableResult<Row> {
    return this.#queryPrepared(this.#runtimeRoute, statement, params, options);
  }

  #queryPrepared<Row>(
    route: StatementRoute,
    statement: MongoPreparedInternals,
    params: unknown,
    options: RuntimeExecuteOptions | undefined,
  ): AsyncIterableResult<Row> {
    const { codecCtx, contextFields } = this.createQueryContexts(route, options);
    let draft: MongoLoweredDraft;
    return this.#statementRows<Row>(
      route,
      () => {
        draft = bindPlaceholders(statement.draft, statement.placeholders, params);
        return this.#statementOptions(route, statement, contextFields);
      },
      codecCtx,
      (run) => {
        checkAborted(codecCtx, 'stream');
        return this.encodeDraft(draft, statement.meta, statement.resultShape, codecCtx, run);
      },
    );
  }

  [mongoPreparedExecute](
    statement: MongoPreparedInternals,
    params: unknown,
    options?: RuntimeExecuteOptions,
  ): Promise<RuntimeStatementStats> {
    return this.#executePrepared(this.#runtimeRoute, statement, params, options);
  }

  async #executePrepared(
    route: StatementRoute,
    statement: MongoPreparedInternals,
    params: unknown,
    options: RuntimeExecuteOptions | undefined,
  ): Promise<RuntimeStatementStats> {
    const { codecCtx, contextFields } = this.createQueryContexts(route, options);
    const draft = bindPlaceholders(statement.draft, statement.placeholders, params);
    return executeStatement(
      {
        middleware: this.middleware,
        plan: statement,
        context: contextFields,
        parent: route.parent,
      },
      async (run: MongoStatementActivityRun) => {
        checkAborted(codecCtx, 'stream');
        const exec = await this.encodeDraft(
          draft,
          statement.meta,
          statement.resultShape,
          codecCtx,
          run,
        );
        checkAborted(codecCtx, 'stream');
        return run.runExecute(exec, () => this.#readDriverStatistics(route, exec));
      },
    );
  }

  override query<Row>(
    plan: MongoQueryPlan & { readonly _row?: Row },
    options?: RuntimeExecuteOptions,
  ): AsyncIterableResult<Row> {
    return this.#queryOn(this.#runtimeRoute, plan, options);
  }

  #queryOn<Row>(
    route: StatementRoute,
    plan: MongoQueryPlan & { readonly _row?: Row },
    options: RuntimeExecuteOptions | undefined,
  ): AsyncIterableResult<Row> {
    const { codecCtx, contextFields } = this.createQueryContexts(route, options);
    return this.#statementRows<Row>(
      route,
      () => this.#statementOptions(route, plan, contextFields),
      codecCtx,
      (run) => this.prepareOperation(plan, codecCtx, run),
    );
  }

  #statementOptions(
    route: StatementRoute,
    plan: QueryPlan,
    context: ActivityContextFields<MongoMiddlewareContext>,
  ): MongoStatementOptions {
    return { middleware: this.middleware, plan, context, parent: route.parent };
  }

  /** The rows of a query, which is sent on the first read. */
  #statementRows<Row>(
    route: StatementRoute,
    begin: () => MongoStatementOptions,
    codecCtx: CodecCallContext,
    prepare: (run: MongoStatementActivityRun) => Promise<MongoExecutionPlan>,
  ): AsyncIterableResult<Row> {
    return new AsyncIterableResult(
      new StatementRows<MongoExecutionPlan, MongoParamRefMutator, MongoMiddlewareContext, Row>({
        begin,
        open: async (run) => this.#decodedRows<Row>(route, run, await prepare(run), codecCtx),
      }),
    );
  }

  #decodedRows<Row>(
    route: StatementRoute,
    run: StatementRowsRun<MongoExecutionPlan, MongoParamRefMutator, MongoMiddlewareContext>,
    exec: MongoExecutionPlan,
    codecCtx: CodecCallContext,
  ): Promise<StatementSteps<Row>> {
    const { resultShape } = exec;
    return run.openRows(
      exec,
      () => route.send(exec),
      (row) => {
        checkAborted(codecCtx, 'stream');
        return blindCast<
          Row | Promise<Row>,
          'a driver row, decoded by the result shape when the plan has one, matches the plan _row phantom'
        >(
          resultShape === undefined
            ? row
            : decodeMongoRow(row, resultShape, this.#codecs, exec.command.collection, codecCtx),
        );
      },
    );
  }

  override execute(
    plan: MongoQueryPlan,
    options?: RuntimeExecuteOptions,
  ): Promise<RuntimeStatementStats> {
    return this.#executeOn(this.#runtimeRoute, plan, options);
  }

  #executeOn(
    route: StatementRoute,
    plan: MongoQueryPlan,
    options: RuntimeExecuteOptions | undefined,
  ): Promise<RuntimeStatementStats> {
    const { codecCtx, contextFields } = this.createQueryContexts(route, options);
    return executeStatement(
      { middleware: this.middleware, plan, context: contextFields, parent: route.parent },
      async (run: MongoStatementActivityRun) => {
        const exec = await this.prepareOperation(plan, codecCtx, run);
        checkAborted(codecCtx, 'stream');
        return run.runExecute(exec, () => this.#readDriverStatistics(route, exec));
      },
    );
  }

  async #readDriverStatistics(
    route: StatementRoute,
    exec: MongoExecutionPlan,
  ): Promise<RuntimeStatementStats> {
    const countField = statisticsCountField(exec.command.kind);
    if (countField === undefined) {
      throw runtimeError(
        'RUNTIME.MONGO_STATISTICS_UNSUPPORTED',
        `Mongo command '${exec.command.kind}' does not expose statement statistics`,
        { commandKind: exec.command.kind },
      );
    }

    let affectedRows: number | undefined;
    for await (const result of route.send(exec)) {
      if (affectedRows !== undefined || !isUnknownRecord(result)) {
        throw invalidStatisticsResult(exec.command.kind, countField);
      }
      const count = result[countField];
      if (typeof count !== 'number') {
        throw invalidStatisticsResult(exec.command.kind, countField);
      }
      affectedRows = count;
    }
    if (affectedRows === undefined) {
      throw invalidStatisticsResult(exec.command.kind, countField);
    }
    return { affectedRows };
  }

  async transaction<R>(fn: (tx: MongoRuntimeTransactionContext) => PromiseLike<R>): Promise<R> {
    this.#assertNotClosed();
    // Starts only once the transaction is in #openTransactions. Otherwise a hook that calls close() at the start would not make it wait for this transaction.
    const transaction = Promise.resolve().then(() => this.#runTransaction(fn));
    this.#openTransactions.add(transaction);
    try {
      return await transaction;
    } finally {
      this.#openTransactions.delete(transaction);
    }
  }

  async #runTransaction<R>(fn: (tx: MongoRuntimeTransactionContext) => PromiseLike<R>): Promise<R> {
    const activity = await this.#startTransactionActivity(undefined);
    let driverTransaction: MongoTransaction;
    try {
      driverTransaction = await this.#driver.beginTransaction();
    } catch (error) {
      await activity.end({ by: 'rollback', outcome: 'failed', commitAttempted: false });
      throw error;
    }
    const transaction = { driverTransaction, activity, level: NestingLevel.outermost() };

    const result = await this.#runCallbackOrRollBack(transaction, fn);
    try {
      await driverTransaction.commit();
    } catch (error) {
      await activity.end({ by: 'commit', outcome: 'failed' });
      throw commitFailedError(error);
    }
    await activity.end({ by: 'commit', outcome: 'succeeded' });
    return result;
  }

  async #runInnerTransaction<R>(
    outer: OpenTransaction,
    fn: (tx: MongoRuntimeTransactionContext) => PromiseLike<R>,
  ): Promise<R> {
    const { driverTransaction } = outer;
    const level = outer.level.enter();
    let activity: TransactionActivityRun<MongoMiddlewareContext>;
    try {
      activity = await this.#startTransactionActivity(outer.activity);
    } catch (error) {
      level.resumeOuter();
      throw error;
    }
    try {
      await driverTransaction.waitForStatements();
    } catch (error) {
      level.resumeOuter();
      await activity.end({ by: 'rollback', outcome: 'failed', commitAttempted: false });
      throw error;
    }

    const result = await this.#runCallbackOrRollBack({ driverTransaction, activity, level }, fn);
    level.resumeOuter();
    await activity.end({ by: 'release', outcome: 'succeeded' });
    return result;
  }

  #startTransactionActivity(
    parent: ActivityParent | undefined,
  ): Promise<TransactionActivityRun<MongoMiddlewareContext>> {
    return startTransactionActivity({
      middleware: this.middleware,
      context: { ...this.#contextFields, scope: 'transaction' },
      parent,
      holdFinishedChildren: this.middleware.some((mw) => mw.activityFinalized !== undefined),
    });
  }

  /** Runs `fn`, and resolves with its result once every statement that was sent has succeeded. Otherwise it rejects, after it has rolled back the whole transaction and ended this transaction's level and activity. The caller must not end them again. */
  async #runCallbackOrRollBack<R>(
    transaction: OpenTransaction,
    fn: (tx: MongoRuntimeTransactionContext) => PromiseLike<R>,
  ): Promise<R> {
    const { driverTransaction, activity, level } = transaction;
    const refuseWork = () => {
      level.end();
      activity.stopAcceptingChildren();
    };

    let result: R;
    try {
      result = await fn(createTransactionContext(this.#uncheckedContext(transaction), level));
    } catch (error) {
      refuseWork();
      await driverTransaction.rollback({ error });
      level.resumeOuter();
      await activity
        .end({ by: 'rollback', outcome: 'succeeded', commitAttempted: false })
        .catch((hookError: unknown) => logDroppedHookError(activity, hookError));
      throw error;
    }

    refuseWork();
    try {
      if (level.hasOpenInner) {
        await driverTransaction.rollback({ error: innerTransactionLeftOpenError() });
      }
      await driverTransaction.waitForStatements();
    } catch (error) {
      level.resumeOuter();
      await activity.end({ by: 'rollback', outcome: 'failed', commitAttempted: false });
      throw commitFailedError(error);
    }
    return result;
  }

  #uncheckedContext(transaction: OpenTransaction): UncheckedTransactionContext {
    const { driverTransaction, activity, level } = transaction;
    const route: StatementRoute = {
      scope: 'transaction',
      parent: activity,
      send: (exec) => {
        level.assertOpen();
        return driverTransaction.execute(exec.command);
      },
    };
    return {
      query: (plan, options) => this.#queryOn(route, plan, options),
      execute: (plan, options) => this.#executeOn(route, plan, options),
      transaction: (fn) => this.#runInnerTransaction(transaction, fn),
      [mongoPreparedQuery]: (statement, params, options) =>
        this.#queryPrepared(route, statement, params, options),
      [mongoPreparedExecute]: (statement, params, options) =>
        this.#executePrepared(route, statement, params, options),
    };
  }

  override close(): Promise<void> {
    this.#closing ??= this.#closeAfterTransactions();
    return this.#closing;
  }

  async #closeAfterTransactions(): Promise<void> {
    if (this.#openTransactions.size > 0) {
      this.#contextFields.log.warn({
        event: 'runtime.close.waiting-for-activities',
        openActivities: 0,
        openTransactions: this.#openTransactions.size,
      });
      await Promise.allSettled(this.#openTransactions);
    }
    await this.#driver.close();
  }
}

function logDroppedHookError(
  activity: TransactionActivityRun<MongoMiddlewareContext>,
  error: unknown,
): void {
  try {
    activity.ctx.log.error({ event: 'middleware.activityEnded.error', error });
  } catch {
    // A failing logger must not replace the error the caller receives.
  }
}

export function createMongoRuntime(options: MongoRuntimeOptions): MongoRuntime {
  return new MongoRuntimeImpl(options);
}
