import { InvariantError } from '@internal/utils/invariant-error';
import { type AsyncIterableResult, resultOf } from './async-iterable-result';
import type { ExecutionPlan } from './query-plan';
import {
  isRowPromise,
  noMoreRows,
  type OnCloseError,
  type RowResult,
  RowsReader,
} from './rows-reader';
import type { ActivityContext, ParamRefMutator, StatementEnded } from './runtime-middleware';
import {
  type StatementActivityRun,
  StatementActivityRunImpl,
  type StatementOptions,
} from './statement-activity-run';
import type { StatementSteps } from './statement-steps';

/** The running activity of a query, handed to the body of {@link queryStatement} to send the statement. */
export interface QueryStatementRun<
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
export interface QueryStatementBody<
  TExec extends ExecutionPlan,
  TMutator extends ParamRefMutator,
  TContext extends ActivityContext,
  Row,
> {
  /** Called on the first read. When it throws, the read rejects and no activity starts. */
  begin(): StatementOptions<TExec, TMutator, TContext>;
  /** Prepares and sends the statement, once its activity has started. */
  open(run: QueryStatementRun<TExec, TMutator, TContext>): Promise<StatementSteps<Row>>;
  /** Called when the last row was read, reading failed or the caller stopped, before the activity ends. When it throws, the activity ends as `failed`. */
  ended?(outcome: StatementEnded['outcome']): void;
  /** Called last, also when `begin` threw. */
  closed?(): void;
}

/** The rows of one statement, which starts on the first read. {@link queryStatement} makes a result of them. */
class StatementRows<
  TExec extends ExecutionPlan,
  TMutator extends ParamRefMutator,
  TContext extends ActivityContext,
  Row,
> extends RowsReader<Row> {
  #body: QueryStatementBody<TExec, TMutator, TContext, Row> | undefined;
  #state: 'idle' | 'running' | 'finished' = 'idle';
  #run: StatementActivityRunImpl<TExec, TMutator, TContext> | undefined;
  #steps: StatementSteps<Row> | undefined;

  constructor(body: QueryStatementBody<TExec, TMutator, TContext, Row>) {
    super();
    this.#body = body;
  }

  async readAll<Out>(map: (row: Row) => Out, onCloseError?: OnCloseError): Promise<Out[]> {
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
      return this.#endAndThrow(error, failedAs, onCloseError);
    }
    await this.#end('succeeded');
    return read;
  }

  next(): RowResult<Row> | Promise<RowResult<Row>> {
    if (this.#state === 'finished') return noMoreRows;
    return this.#steps === undefined ? this.#open().then(this.#step) : this.#step(this.#steps);
  }

  async stop(): Promise<void> {
    await this.#stop();
  }

  async throw(error: unknown): Promise<RowResult<Row>> {
    await this.#stop({ error });
    throw error;
  }

  readonly #step = (steps: StatementSteps<Row>): RowResult<Row> | Promise<RowResult<Row>> => {
    let result: RowResult<Row>;
    try {
      const step = steps.next();
      if (isRowPromise(step)) return Promise.resolve(step).then(this.#endIfDone, this.#fail);
      result = step;
    } catch (error) {
      return this.#fail(error);
    }
    return this.#endIfDone(result);
  };

  readonly #endIfDone = (result: RowResult<Row>): RowResult<Row> | Promise<RowResult<Row>> => {
    let done: boolean;
    try {
      done = result.done === true;
    } catch (error) {
      // The steps of a runtime that somebody wrote may give something that isn't a result.
      return this.#fail(error);
    }
    return done ? this.#end('succeeded').then(() => noMoreRows) : result;
  };

  readonly #fail = (error: unknown): Promise<never> => this.#endAndThrow(error, 'failed');

  async #open(): Promise<StatementSteps<Row>> {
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
    onEndError?: OnCloseError,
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
    if (failure !== undefined) throw failure.error;
  }
}

/**
 * Runs one `query()` statement as an activity, and gives its rows as a result. The first read starts it: `activityStarted`, then the rows, then `activityEnded` and, unless a transaction holds it, `activityFinalized`. Each fires exactly once, whether every row is read (`succeeded`), reading fails (`failed`) or the caller stops (`stopped`). When the parent no longer accepts work, the first read rejects and no hook runs.
 *
 * When something fails and ending the statement fails too, the caller gets the first error, which is their own when they threw one in.
 */
export function queryStatement<
  TExec extends ExecutionPlan,
  TMutator extends ParamRefMutator,
  TContext extends ActivityContext,
  Row,
>(body: QueryStatementBody<TExec, TMutator, TContext, Row>): AsyncIterableResult<Row> {
  return resultOf(new StatementRows(body));
}
