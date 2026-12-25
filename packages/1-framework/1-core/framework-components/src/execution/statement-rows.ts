import type { ExecutionPlan } from './query-plan';
import {
  iteratorConsumedError,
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
  /** Runs `intercept.onQuery`, then `runDriver()` when no handler supplied rows. Each step passes a driver row to `onRow`, counts the row and reads it with `read`. A row that middleware supplied is not passed to `onRow`. */
  openRows<Raw, Row>(
    exec: TExec,
    runDriver: () => AsyncIterable<Raw>,
    read: (raw: Raw) => Row | Promise<Row>,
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
  /** Called when the last row was read, reading failed or the caller stopped, before the activity ends. */
  ended?(outcome: StatementEnded['outcome']): void;
  /** Called last, also when `begin` threw. */
  closed?(): void;
}

/**
 * The rows of one `query()` statement, run as an activity. The first read starts it: `activityStarted`, then the rows, then `activityEnded` and, unless a transaction holds it, `activityFinalized`. Each fires exactly once, whether every row is read (`succeeded`), reading fails (`failed`) or the caller stops (`stopped`). When the parent no longer accepts work, the first read rejects and no hook runs.
 *
 * When reading fails and closing the rows fails too, the caller gets the first error.
 */
export class StatementRows<
  TExec extends ExecutionPlan,
  TMutator extends ParamRefMutator,
  TContext extends ActivityContext,
  Row,
> implements RowSource<Row>
{
  readonly #body: StatementRowsBody<TExec, TMutator, TContext, Row>;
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
    const steps = await this.#open();
    const read: Out[] = [];
    let failedAs: 'failed' | 'stopped' = 'failed';
    try {
      while (true) {
        const step = steps.next();
        const result = step instanceof Promise ? await step : step;
        if (result.done === true) break;
        failedAs = 'stopped';
        read.push(map(result.value));
        failedAs = 'failed';
      }
    } catch (error) {
      return this.#endAfter(error, failedAs);
    }
    await this.#end('succeeded');
    return read;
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
      return this.#endAfter(error, 'failed');
    }
    return step instanceof Promise ? step.then(this.#pass, this.#fail) : this.#pass(step);
  };

  readonly #pass = (result: RowResult<Row>): RowResult<Row> | Promise<RowResult<Row>> =>
    result.done === true ? this.#end('succeeded').then(() => noMoreRows) : result;

  readonly #fail = (error: unknown): Promise<never> => this.#endAfter(error, 'failed');

  async #open(): Promise<StatementSteps<Row>> {
    this.#state = 'running';
    let run: StatementActivityRunImpl<TExec, TMutator, TContext>;
    try {
      run = new StatementActivityRunImpl(this.#body.begin(), 'rows');
      run.attach();
    } catch (error) {
      this.#state = 'finished';
      this.#body.closed?.();
      throw error;
    }
    this.#run = run;
    try {
      await run.start();
      this.#steps = await this.#body.open(run);
      return this.#steps;
    } catch (error) {
      return this.#endAfter(error, 'failed');
    }
  }

  async #stop(thrown?: { readonly error: unknown }): Promise<void> {
    if (this.#state === 'running') await this.#end('stopped', thrown);
    else this.#state = 'finished';
  }

  /** Ends the activity because of `error` and rejects with it, also when closing the rows fails. */
  async #endAfter(error: unknown, outcome: 'failed' | 'stopped'): Promise<never> {
    await this.#end(outcome).catch(() => undefined);
    throw error;
  }

  async #end(
    outcome: StatementEnded['outcome'],
    thrown?: { readonly error: unknown },
  ): Promise<void> {
    this.#state = 'finished';
    let closing: { readonly error: unknown } | undefined;
    if (outcome !== 'succeeded') {
      try {
        await this.#steps?.close(thrown);
      } catch (error) {
        closing = { error };
      }
    }
    const final = closing === undefined ? outcome : 'failed';
    try {
      this.#body.ended?.(final);
      await this.#run?.end(final);
    } finally {
      this.#body.closed?.();
    }
    if (closing !== undefined) throw closing.error;
  }
}
