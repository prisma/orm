import { blindCast } from '@internal/utils/casts';
import { brandedAnnotations } from '../annotations';
import {
  type ActivityChildSlot,
  type ActivityParent,
  type ActivityRecord,
  createActivityRecord,
  endActivity,
} from './activity-lifecycle';
import type { ExecutionPlan, QueryPlan } from './query-plan';
import { checkAborted, raceAgainstAbort } from './race-against-abort';
import { sameRow } from './row-source';
import type {
  ActivityContext,
  ActivityContextFields,
  ParamRefMutator,
  RuntimeMiddleware,
  RuntimeStatementStats,
  StatementActivity,
  StatementEnded,
} from './runtime-middleware';
import { SourceSteps, type StatementSteps } from './statement-steps';

/** How a family runtime starts one statement activity. */
export interface StatementOptions<
  TExec extends ExecutionPlan,
  TMutator extends ParamRefMutator,
  TContext extends ActivityContext,
> {
  readonly middleware: ReadonlyArray<RuntimeMiddleware<TExec, TMutator>>;
  /** The plan the caller sent. */
  readonly plan: QueryPlan;
  readonly context: ActivityContextFields<TContext>;
  /** The open activity the statement runs beneath, such as the transaction it was sent on. */
  readonly parent: ActivityParent | undefined;
}

/** One running statement activity, handed to the family's statement body. */
export interface StatementActivityRun<
  TExec extends ExecutionPlan,
  TMutator extends ParamRefMutator,
  TContext extends ActivityContext,
> {
  readonly activity: StatementActivity;
  readonly ctx: TContext;
  /** Runs every `beforeEncode` hook in registration order, raced against `ctx.signal`. */
  beforeEncode(draft: TExec, params?: TMutator): Promise<void>;
  /** Runs `intercept.onQuery`, then the intercepted rows or `runDriver()` with `onRow` for each driver row. `runDriver` is called only when no handler supplied rows. */
  runQuery<Row>(exec: TExec, runDriver: () => AsyncIterable<Row>): AsyncIterable<Row>;
  /** Runs `intercept.onExecute`, then `runDriver()` when no handler supplied statistics. */
  runExecute(
    exec: TExec,
    runDriver: () => Promise<RuntimeStatementStats>,
  ): Promise<RuntimeStatementStats>;
}

export class StatementActivityRunImpl<
  TExec extends ExecutionPlan,
  TMutator extends ParamRefMutator,
  TContext extends ActivityContext,
> implements StatementActivityRun<TExec, TMutator, TContext>
{
  readonly activity: StatementActivity;
  readonly ctx: TContext;
  readonly #middleware: ReadonlyArray<RuntimeMiddleware<TExec, TMutator>>;
  readonly #parent: ActivityParent | undefined;
  readonly #record: ActivityRecord<TContext>;
  #slot: ActivityChildSlot | undefined;
  #runStartedAt: number | undefined;
  #source: 'driver' | 'middleware' = 'driver';
  #rowCount = 0;
  #stats: RuntimeStatementStats | undefined;

  constructor(options: StatementOptions<TExec, TMutator, TContext>, returns: 'rows' | 'stats') {
    const { plan } = options;
    this.activity = {
      id: crypto.randomUUID(),
      kind: 'statement',
      returns,
      plan,
      annotations: brandedAnnotations(plan.meta.annotations),
    };
    this.#middleware = options.middleware;
    this.#parent = options.parent;
    this.#record = createActivityRecord<TContext>(
      options.middleware,
      this.activity,
      options.context,
      options.parent,
    );
    this.ctx = this.#record.ctx;
  }

  /** Adopts the statement into its parent; throws when the parent no longer accepts work. */
  attach(): void {
    this.#slot = this.#parent?.adopt(this.#record);
  }

  start(): Promise<void> {
    return this.#record.started();
  }

  end(outcome: StatementEnded['outcome']): Promise<void> {
    if (outcome === 'failed') this.#slot?.statementFailed();
    return endActivity(
      this.#record,
      this.#endedResult(outcome),
      { outcome: outcome === 'succeeded' ? 'committed' : 'unknown' },
      this.#slot,
      this.#record.finalize,
    );
  }

  async beforeEncode(draft: TExec, params?: TMutator): Promise<void> {
    for (const mw of this.#middleware) {
      if (!mw.beforeEncode) continue;
      checkAborted(this.ctx, 'beforeEncode');
      const work = mw.beforeEncode(draft, this.ctx, params);
      if (work !== undefined) {
        await raceAgainstAbort(Promise.resolve(work), this.ctx.signal, 'beforeEncode');
      }
    }
  }

  /** Runs `intercept.onQuery`, then `runDriver()` when no handler supplied rows, and reads each row with `read` after `onRow` saw it and it was counted. */
  async openRows<Raw, Row>(
    exec: TExec,
    runDriver: () => AsyncIterable<Raw>,
    read: (raw: Raw) => Row | Promise<Row>,
  ): Promise<StatementSteps<Row>> {
    this.#runStartedAt = Date.now();
    const intercepted = await this.#interceptQuery<Raw>(exec);
    const observers =
      intercepted === undefined ? this.#middleware.filter((mw) => mw.onRow !== undefined) : [];
    const observe = async (raw: Raw): Promise<void> => {
      const row = blindCast<Record<string, unknown>, 'driver rows are opaque records'>(raw);
      for (const mw of observers) await mw.onRow?.(row, exec, this.ctx);
    };
    const count = (raw: Raw): Row | Promise<Row> => {
      this.#rowCount++;
      return read(raw);
    };
    return new SourceSteps(
      intercepted ?? runDriver(),
      observers.length === 0 ? count : (raw) => observe(raw).then(() => count(raw)),
    );
  }

  async *runQuery<Row>(exec: TExec, runDriver: () => AsyncIterable<Row>): AsyncGenerator<Row> {
    const steps = await this.openRows(exec, runDriver, sameRow);
    try {
      for (let row = await steps.next(); row.done !== true; row = await steps.next()) {
        yield row.value;
      }
    } catch (error) {
      await steps.close().catch(() => undefined);
      throw error;
    } finally {
      await steps.close();
    }
  }

  async #interceptQuery<Row>(exec: TExec): Promise<AsyncIterable<Row> | Iterable<Row> | undefined> {
    for (const mw of this.#middleware) {
      const intercept = mw.intercept;
      if (intercept?.onQuery === undefined) continue;
      this.#source = 'middleware';
      const result = await intercept.onQuery(exec, this.ctx);
      if (result === undefined) {
        this.#source = 'driver';
        continue;
      }
      this.ctx.log.debug?.({ event: 'middleware.intercept.onQuery', middleware: mw.name });
      return blindCast<
        AsyncIterable<Row> | Iterable<Row>,
        'the caller types rows through the plan; intercepted rows are the same opaque records'
      >(result.rows);
    }
    return undefined;
  }

  async runExecute(
    exec: TExec,
    runDriver: () => Promise<RuntimeStatementStats>,
  ): Promise<RuntimeStatementStats> {
    this.#runStartedAt = Date.now();
    for (const mw of this.#middleware) {
      const intercept = mw.intercept;
      if (intercept?.onExecute === undefined) continue;
      this.#source = 'middleware';
      const result = await intercept.onExecute(exec, this.ctx);
      if (result === undefined) {
        this.#source = 'driver';
        continue;
      }
      this.ctx.log.debug?.({ event: 'middleware.intercept.onExecute', middleware: mw.name });
      this.#stats = result.stats;
      return result.stats;
    }
    this.#stats = await runDriver();
    return this.#stats;
  }

  #endedResult(outcome: StatementEnded['outcome']): StatementEnded {
    const latencyMs = this.#runStartedAt === undefined ? 0 : Date.now() - this.#runStartedAt;
    const base = { kind: 'statement', outcome, latencyMs, source: this.#source } as const;
    if (this.activity.returns === 'rows') {
      return { ...base, returns: 'rows', rowCount: this.#rowCount };
    }
    return outcome === 'succeeded' && this.#stats !== undefined
      ? { ...base, returns: 'stats', stats: this.#stats }
      : { ...base, returns: 'stats' };
  }
}
