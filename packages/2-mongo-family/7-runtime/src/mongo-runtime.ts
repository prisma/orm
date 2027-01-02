import type { CodecCallContext } from '@internal/framework-components/codec';
import {
  type ActivityContextFields,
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
} from '@internal/framework-components/runtime';
import type { MongoCodecTypesBase } from '@internal/mongo-contract';
import type { MongoAdapter, MongoDriver, MongoLoweredDraft } from '@internal/mongo-lowering';
import {
  addWriteAppliedToDecodeFailure,
  assertShapeCodecsRegistered,
  rememberWriteResultFromDriver,
} from '@internal/mongo-query-ast/document-reads';
import type {
  AnyMongoCommand,
  MongoCodecLookup,
  MongoExecutionContext,
  MongoQueryExecutor,
  MongoQueryPlan,
  MongoResultShape,
} from '@internal/mongo-query-ast/execution';
import type { AnyMongoDmlWireCommand } from '@internal/mongo-wire';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { type StructuredError, structuredError } from '@internal/utils/structured-error';
import { decodeMongoRow, type ReturningCommand } from './codecs/decoding';
import { runtimeLog } from './console-log';
import { computeMongoContentHash } from './content-hash';
import type { MongoExecutionPlan } from './mongo-execution-plan';
import type { MongoMiddleware, MongoMiddlewareContext } from './mongo-middleware';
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

/** The commands that change documents. Any other one counts as a read. */
const WRITE_COMMANDS: ReadonlySet<string> = new Set<AnyMongoDmlWireCommand['kind']>([
  'insertOne',
  'insertMany',
  'updateOne',
  'updateMany',
  'deleteOne',
  'deleteMany',
  'findOneAndUpdate',
  'findOneAndDelete',
]);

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
  #closed = false;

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
      // When MongoRuntimeImpl grows connection()/transaction() surfaces,
      // derive a scope-narrowed ctx per call (mirror
      // SqlRuntimeBase#ea_executeStatisticsAgainstQueryable in `sql-runtime.ts`).
      scope: 'runtime',
    };

    super({ middleware, ctx });
    this.#contextFields = ctx;

    this.#adapter = options.adapter;
    this.#driver = options.driver;
    this.#codecs = options.context.codecs;
  }

  /* v8 ignore start -- one-phase lower satisfies RuntimeCore; operations use the split preparation pipeline */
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
  /* v8 ignore stop */

  protected override runDriver(exec: MongoExecutionPlan): AsyncIterable<Record<string, unknown>> {
    if (this.#closed) {
      throw runtimeClosedError();
    }
    return this.#driver.execute<Record<string, unknown>>(exec.command);
  }

  protected override runExecute(exec: MongoExecutionPlan): Promise<RuntimeStatementStats> {
    return this.#readDriverStatistics(exec);
  }

  private createQueryContexts(options: RuntimeExecuteOptions | undefined): {
    readonly codecCtx: CodecCallContext;
    readonly contextFields: ActivityContextFields<MongoMiddlewareContext>;
  } {
    const signal = options?.signal;
    const codecCtx: CodecCallContext = signal === undefined ? {} : { signal };
    const contextFields: ActivityContextFields<MongoMiddlewareContext> = {
      ...this.#contextFields,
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
    const { codecCtx, contextFields } = this.createQueryContexts(options);
    let draft: MongoLoweredDraft;
    return this.#statementRows<Row>(
      () => {
        draft = bindPlaceholders(statement.draft, statement.placeholders, params);
        return this.#statementOptions(statement, contextFields);
      },
      codecCtx,
      (run) => {
        checkAborted(codecCtx, 'stream');
        return this.encodeDraft(draft, statement.meta, statement.resultShape, codecCtx, run);
      },
    );
  }

  async [mongoPreparedExecute](
    statement: MongoPreparedInternals,
    params: unknown,
    options?: RuntimeExecuteOptions,
  ): Promise<RuntimeStatementStats> {
    const { codecCtx, contextFields } = this.createQueryContexts(options);
    const draft = bindPlaceholders(statement.draft, statement.placeholders, params);
    return executeStatement(
      { middleware: this.middleware, plan: statement, context: contextFields, parent: undefined },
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
        return run.runExecute(exec, () => this.runExecute(exec));
      },
    );
  }

  override query<Row>(
    plan: MongoQueryPlan & { readonly _row?: Row },
    options?: RuntimeExecuteOptions,
  ): AsyncIterableResult<Row> {
    const { codecCtx, contextFields } = this.createQueryContexts(options);
    return this.#statementRows<Row>(
      () => this.#statementOptions(plan, contextFields),
      codecCtx,
      (run) => this.prepareOperation(plan, codecCtx, run),
    );
  }

  #statementOptions(
    plan: QueryPlan,
    context: ActivityContextFields<MongoMiddlewareContext>,
  ): MongoStatementOptions {
    return { middleware: this.middleware, plan, context, parent: undefined };
  }

  /** The rows of a query, which is sent on the first read. */
  #statementRows<Row>(
    begin: () => MongoStatementOptions,
    codecCtx: CodecCallContext,
    prepare: (run: MongoStatementActivityRun) => Promise<MongoExecutionPlan>,
  ): AsyncIterableResult<Row> {
    return new AsyncIterableResult(
      new StatementRows<MongoExecutionPlan, MongoParamRefMutator, MongoMiddlewareContext, Row>({
        begin,
        open: async (run) => this.#decodedRows<Row>(run, await prepare(run), codecCtx),
      }),
    );
  }

  #decodedRows<Row>(
    run: StatementRowsRun<MongoExecutionPlan, MongoParamRefMutator, MongoMiddlewareContext>,
    exec: MongoExecutionPlan,
    codecCtx: CodecCallContext,
  ): Promise<StatementSteps<Row>> {
    const { resultShape, command } = exec;
    if (resultShape !== undefined) {
      assertShapeCodecsRegistered(resultShape, this.#codecs, command.collection);
    }
    const isWrite = WRITE_COMMANDS.has(command.kind);
    // Stays false when a middleware supplies the rows, because then nothing was written.
    let written = false;
    const returnedBy = (): ReturningCommand => {
      if (!isWrite) return 'read';
      if (command.kind === 'insertOne' || command.kind === 'insertMany') return 'insert';
      return written && command.kind === 'findOneAndDelete' ? 'delete' : 'write';
    };
    const decode = (row: unknown, shape: MongoResultShape): Promise<unknown> => {
      const { collection } = command;
      const decoded = decodeMongoRow(row, shape, this.#codecs, collection, codecCtx, returnedBy());
      return written
        ? decoded.catch((error: unknown) => {
            throw addWriteAppliedToDecodeFailure(error);
          })
        : decoded;
    };
    return run.openRows(
      exec,
      () => {
        written = isWrite;
        return this.runDriver(exec);
      },
      (row) => {
        checkAborted(codecCtx, 'stream');
        if (written) rememberWriteResultFromDriver(row);
        return blindCast<
          Row | Promise<Row>,
          'a driver row, decoded by the result shape when the plan has one, matches the plan _row phantom'
        >(resultShape === undefined ? row : decode(row, resultShape));
      },
    );
  }

  override execute(
    plan: MongoQueryPlan,
    options?: RuntimeExecuteOptions,
  ): Promise<RuntimeStatementStats> {
    const { codecCtx, contextFields } = this.createQueryContexts(options);
    return executeStatement(
      { middleware: this.middleware, plan, context: contextFields, parent: undefined },
      async (run: MongoStatementActivityRun) => {
        const exec = await this.prepareOperation(plan, codecCtx, run);
        checkAborted(codecCtx, 'stream');
        return run.runExecute(exec, () => this.runExecute(exec));
      },
    );
  }

  async #readDriverStatistics(exec: MongoExecutionPlan): Promise<RuntimeStatementStats> {
    if (this.#closed) {
      throw runtimeClosedError();
    }
    const countField = statisticsCountField(exec.command.kind);
    if (countField === undefined) {
      throw runtimeError(
        'RUNTIME.MONGO_STATISTICS_UNSUPPORTED',
        `Mongo command '${exec.command.kind}' does not expose statement statistics`,
        { commandKind: exec.command.kind },
      );
    }

    let affectedRows: number | undefined;
    for await (const result of this.#driver.execute<unknown>(exec.command)) {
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

  override async close(): Promise<void> {
    this.#closed = true;
    await this.#driver.close();
  }
}

export function createMongoRuntime(options: MongoRuntimeOptions): MongoRuntime {
  return new MongoRuntimeImpl(options);
}
