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
import type {
  ActivityContext,
  ActivityContextFields,
  ParamRefMutator,
  RuntimeMiddleware,
  RuntimeStatementStats,
  StatementActivity,
  StatementEnded,
} from './runtime-middleware';
import { ArraySteps, SourceSteps, type StatementSteps } from './statement-steps';

const trialArray = (process.env['TRIAL'] ?? '').includes('b');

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

  /** See `StatementRowsRun.openRows`. */
  async openRows<Raw, Row>(
    exec: TExec,
    runDriver: () =>
      | AsyncIterable<Raw>
      | Iterable<Raw>
      | Promise<AsyncIterable<Raw> | Iterable<Raw>>,
    read: (row: Raw | Record<string, unknown>) => Row | Promise<Row>,
    toRecord: (raw: Raw) => Record<string, unknown> = opaqueRecord,
  ): Promise<StatementSteps<Row>> {
    this.#runStartedAt = Date.now();
    const count = (row: Raw | Record<string, unknown>): Row | Promise<Row> => {
      this.#rowCount++;
      return read(row);
    };
    // Statements that start together reach the driver in the order they start only while this waits as often as `runExecute` does before it calls the driver. So each handler is awaited here, and the driver's first row is asked for at once.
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
      return new SourceSteps<Record<string, unknown>, Row>(result.rows, count);
    }

    const stepsOf = (rows: AsyncIterable<Raw> | Iterable<Raw>): StatementSteps<Row> => {
      const observers = this.#middleware.filter((mw) => mw.onRow !== undefined);
      if (trialArray && observers.length === 0 && Array.isArray(rows)) {
        return new ArraySteps<Raw, Row>(rows, count);
      }
      if (observers.length === 0) return new SourceSteps(rows, count).start();
      return new SourceSteps(rows, async (raw: Raw) => {
        const record = toRecord(raw);
        for (const mw of observers) await mw.onRow?.(record, exec, this.ctx);
        return count(record);
      }).start();
    };
    const answer = runDriver();
    // Not awaited when it is iterable already: a query's own result is both, and awaiting it would read every row.
    return isIterable(answer) ? stepsOf(answer) : answer.then(stepsOf);
  }

  async *runQuery<Row>(exec: TExec, runDriver: () => AsyncIterable<Row>): AsyncGenerator<Row> {
    const steps = await this.openRows(exec, runDriver, (row) =>
      blindCast<Row, 'the caller types rows through the plan; supplied rows are the same records'>(
        row,
      ),
    );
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

function opaqueRecord(raw: unknown): Record<string, unknown> {
  return blindCast<Record<string, unknown>, 'without toRecord, driver rows are opaque records'>(
    raw,
  );
}

function isIterable<Raw>(
  rows: AsyncIterable<Raw> | Iterable<Raw> | Promise<AsyncIterable<Raw> | Iterable<Raw>>,
): rows is AsyncIterable<Raw> | Iterable<Raw> {
  return Symbol.asyncIterator in rows || Symbol.iterator in rows;
}
