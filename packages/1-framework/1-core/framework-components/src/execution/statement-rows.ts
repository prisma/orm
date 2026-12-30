import { InvariantError } from '@internal/utils/invariant-error';
import type { ExecutionPlan } from './query-plan';
import {
  callCloseErrorHandler,
  isRowPromise,
  iteratorConsumedError,
  nextSkippingQueue,
  noMoreRows,
  ReadQueue,
  type RowResult,
  RowSource,
} from './row-source';
import type { ActivityContext, ParamRefMutator, StatementEnded } from './runtime-middleware';
import {
  type StatementActivityRun,
  StatementActivityRunImpl,
  type StatementOptions,
} from './statement-activity-run';
import type { StatementSteps } from './statement-steps';

/** The running activity of a {@link StatementRows}, handed to its body to send the statement. */
export interface StatementRowsRun<
  TExec extends ExecutionPlan,
  TMutator extends ParamRefMutator,
  TContext extends ActivityContext,
> extends StatementActivityRun<TExec, TMutator, TContext> {
  /**
   * Runs `intercept.onQuery`, then `runDriver()` when no handler supplied rows. The driver may answer with rows it fetches as they are read, or with every row at once.
   *
   * Each step passes a driver row to `onRow`, counts the row and reads it with `read`. A row that middleware supplied is not passed to `onRow`. Driver rows that are not records need `toRecord`: when a middleware has `onRow`, it makes the record that `onRow` gets, and `read` then gets that record too, so it sees what `onRow` changed. Without such a middleware, `toRecord` is not called.
   */
  openRows<Raw, Row>(
    exec: TExec,
    runDriver: () =>
      | AsyncIterable<Raw>
      | Iterable<Raw>
      | Promise<AsyncIterable<Raw> | Iterable<Raw>>,
    read: (row: Raw | Record<string, unknown>) => Row | Promise<Row>,
    toRecord?: (raw: Raw) => Record<string, unknown>,
  ): Promise<StatementSteps<Row>>;
}

/** What a family runtime does to run one `query()` statement. */
export interface StatementRowsBody<
  TExec extends ExecutionPlan,
  TMutator extends ParamRefMutator,
  TContext extends ActivityContext,
  Row,
> {
  /** Called on the first read. When it throws, the read rejects and no activity starts. */
  begin(): StatementOptions<TExec, TMutator, TContext>;
  /** Prepares and sends the statement, once its activity has started. */
  open(run: StatementRowsRun<TExec, TMutator, TContext>): Promise<StatementSteps<Row>>;
  /** Called when the last row was read, reading failed or the caller stopped, before the activity ends. When it throws, the activity ends as `failed`. */
  ended?(outcome: StatementEnded['outcome']): void;
  /** Called last, also when `begin` threw. */
  closed?(): void;
}

/** Records that a result reads `rows`. Throws when `rows` is a {@link StatementRows} that another result already reads, because each of the two would get only some of the rows. */
export let claimIfStatementRows: (rows: object) => void;

/**
 * The rows of one `query()` statement, run as an activity. The first read starts it: `activityStarted`, then the rows, then `activityEnded` and, unless a transaction holds it, `activityFinalized`. Each fires exactly once, whether every row is read (`succeeded`), reading fails (`failed`) or the caller stops (`stopped`). When the parent no longer accepts work, the first read rejects and no hook runs.
 *
 * When something fails and ending the statement fails too, the caller gets the first error, which is their own when they threw one in.
 */
export class StatementRows<
  TExec extends ExecutionPlan,
  TMutator extends ParamRefMutator,
  TContext extends ActivityContext,
  Row,
> implements RowSource<Row>
{
  static {
    claimIfStatementRows = (rows) => {
      if (!(#claimed in rows)) return;
      if (rows.#claimed) throw iteratorConsumedError('otherResultOfStatementRows');
      rows.#claimed = true;
    };
  }

  #claimed = false;
  #body: StatementRowsBody<TExec, TMutator, TContext, Row> | undefined;
  readonly #queue = new ReadQueue<Row>();
  #state: 'idle' | 'running' | 'finished' = 'idle';
  #readWhole = false;
  #run: StatementActivityRunImpl<TExec, TMutator, TContext> | undefined;
  #steps: StatementSteps<Row> | undefined;

  constructor(body: StatementRowsBody<TExec, TMutator, TContext, Row>) {
    this.#body = body;
  }

  async [RowSource]<Out>(map: (row: Row) => Out): Promise<Out[]> {
    if (this.#state !== 'idle') {
      throw iteratorConsumedError(this.#readWhole ? 'bufferedArray' : 'iterator');
    }
    this.#readWhole = true;
    this.#queue.hold();
    const steps = await this.#open();
    const read: Out[] = [];
    let failedAs: 'failed' | 'stopped' = 'failed';
    try {
      while (true) {
        const step = steps.next();
        const result = isRowPromise(step) ? await step : step;
        if (result.done === true) break;
        failedAs = 'stopped';
        read.push(map(result.value));
        failedAs = 'failed';
      }
    } catch (error) {
      return this.#endAndThrow(error, failedAs, (closeError) =>
        callCloseErrorHandler(map, closeError),
      );
    }
    await this.#end('succeeded');
    return read;
  }

  /** Only a row source that reads this one may call this. `QueueSkippableRowSource` says why. @internal */
  [nextSkippingQueue](): RowResult<Row> | Promise<RowResult<Row>> {
    if (this.#readWhole) return Promise.reject(iteratorConsumedError('bufferedArray'));
    return this.#read();
  }

  next(): Promise<IteratorResult<Row, void>> {
    if (this.#readWhole) return Promise.reject(iteratorConsumedError('bufferedArray'));
    return this.#queue.run(this.#read);
  }

  return(): Promise<IteratorResult<Row, void>> {
    return this.#queue.run(async () => {
      await this.#stop();
      return noMoreRows;
    });
  }

  throw(error: unknown): Promise<IteratorResult<Row, void>> {
    return this.#queue.run(async () => {
      await this.#stop({ error });
      throw error;
    });
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.return();
  }

  readonly #read = (): RowResult<Row> | Promise<RowResult<Row>> => {
    if (this.#state === 'finished') return noMoreRows;
    return this.#steps === undefined ? this.#open().then(this.#step) : this.#step(this.#steps);
  };

  readonly #step = (steps: StatementSteps<Row>): RowResult<Row> | Promise<RowResult<Row>> => {
    let step: RowResult<Row> | Promise<RowResult<Row>>;
    try {
      step = steps.next();
    } catch (error) {
      return this.#endAndThrow(error, 'failed');
    }
    return isRowPromise(step)
      ? Promise.resolve(step).then(this.#endIfDone, this.#fail)
      : this.#endIfDone(step);
  };

  readonly #endIfDone = (result: RowResult<Row>): RowResult<Row> | Promise<RowResult<Row>> =>
    result.done === true ? this.#end('succeeded').then(() => noMoreRows) : result;

  readonly #fail = (error: unknown): Promise<never> => this.#endAndThrow(error, 'failed');

  async #open(): Promise<StatementSteps<Row>> {
    // Somebody may have called `next()` on this object while a result reads it, too. Without this check, the statement would be sent twice.
    if (this.#state !== 'idle') throw iteratorConsumedError('iterator');
    const body = this.#body;
    if (body === undefined) throw new InvariantError('The rows of a statement are opened once');
    this.#state = 'running';
    let run: StatementActivityRunImpl<TExec, TMutator, TContext>;
    try {
      run = new StatementActivityRunImpl(body.begin(), 'rows');
      run.attach();
    } catch (error) {
      this.#state = 'finished';
      this.#body = undefined;
      try {
        body.closed?.();
      } catch {
        // The caller gets the first error.
      }
      if (this.#readWhole) this.#queue.release();
      throw error;
    }
    this.#run = run;
    try {
      await run.start();
      this.#steps = await body.open(run);
      return this.#steps;
    } catch (error) {
      return this.#endAndThrow(error, 'failed');
    }
  }

  async #stop(thrown?: { readonly error: unknown }): Promise<void> {
    if (this.#state === 'running') return this.#end('stopped', thrown);
    this.#state = 'finished';
    this.#body = undefined;
  }

  /** Ends the activity because of `error` and rejects with it, also when closing the rows fails. */
  async #endAndThrow(
    error: unknown,
    outcome: 'failed' | 'stopped',
    onEndError?: (endError: unknown) => void,
  ): Promise<never> {
    await this.#end(outcome).catch((endError: unknown) => onEndError?.(endError));
    throw error;
  }

  async #end(
    outcome: StatementEnded['outcome'],
    thrown?: { readonly error: unknown },
  ): Promise<void> {
    const steps = this.#steps;
    const run = this.#run;
    const body = this.#body;
    // A caller may keep the result, which must not keep the statement in memory.
    this.#steps = undefined;
    this.#run = undefined;
    this.#body = undefined;
    this.#state = 'finished';
    let failure: { readonly error: unknown } | undefined;
    if (outcome !== 'succeeded') {
      try {
        await steps?.close(thrown);
      } catch (error) {
        failure = { error };
      }
    }
    // Everything after the closing runs whatever fails, and the first error is the one reported.
    try {
      body?.ended?.(failure === undefined ? outcome : 'failed');
    } catch (error) {
      failure ??= thrown ?? { error };
    }
    try {
      await run?.end(failure === undefined ? outcome : 'failed');
    } catch (error) {
      failure ??= thrown ?? { error };
    }
    try {
      body?.closed?.();
    } catch (error) {
      failure ??= thrown ?? { error };
    }
    if (this.#readWhole) this.#queue.release();
    if (failure !== undefined) throw failure.error;
  }
}
