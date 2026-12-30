import {
  type ActivityParent,
  type AsyncIterableResult,
  type ClientActivityKind,
  type RuntimeExecuteOptions,
  runtimeError,
  type StartActivity,
  type TransactionActivityRun,
} from '@internal/framework-components/runtime';
import type {
  SqlConnection,
  SqlExecuteRequest,
  SqlQueryable,
  SqlQueryResult,
  SqlStatementStats,
  SqlTransaction,
} from '@internal/sql-relational-core/ast';
import type { SqlExecutionPlan, SqlQueryPlan } from '@internal/sql-relational-core/plan';
import { invariant } from '@internal/utils/assertions';
import { blindCast } from '@internal/utils/casts';
import {
  type ActivityHandle,
  type ActivitySource,
  type ActivitySourceTarget,
  activitySource,
  type HashablePlan,
} from './activity-handle';
import type { SqlMiddlewareContext } from './middleware/sql-middleware';
import {
  type PreparedStatementExecuteTarget,
  preparedStatementExecute,
} from './prepared/prepared-execute';
import {
  type PreparedStatementQueryTarget,
  preparedStatementQuery,
} from './prepared/prepared-query';
import type { PreparedExecutionImpl, PreparedStatementImpl } from './prepared/prepared-statement';
import type { PreparedExecution, PreparedStatement } from './prepared/types';
import type { ActivityRoute, RuntimeTransaction, RuntimeTransactionOptions } from './sql-runtime';
import { type StackEntry, TransactionStack } from './transaction-stack';
import {
  type SettledTransactionTarget,
  type TransactionSettlementState,
  transactionSettlement,
} from './transaction-state';
import { UnansweredStatements } from './unanswered-statements';

type TransactionRun = TransactionActivityRun<SqlMiddlewareContext>;

export interface OpenTransaction {
  readonly activity: TransactionRun;
  readonly assertAcceptsStatements: () => void;
  readonly assertOpen: () => void;
  /** Whether the database has not confirmed the transaction yet, because its `BEGIN` goes with the first statement. */
  readonly isStarting: () => boolean;
  /** Called when the connection is released or destroyed. */
  readonly connectionGivenUp: () => void;
  /** Records a statement sent at this level; the returned callback records that the database answered it, or that it will not be sent. A savepoint opens only when none is left. */
  readonly beginStatement: () => () => void;
  readonly transactionBeneath: (parent: ActivityParent) => Promise<RuntimeTransaction>;
}

/** A driver transaction together with the transaction the runtime began on it, whose children its statements are. A type test checks that it has every member of `SqlQueryable`, the optional ones included. */
export class TransactionQueryable
  implements SqlQueryable, Pick<Required<SqlQueryable>, 'queryAll'>
{
  readonly transaction: OpenTransaction;
  declare readonly explain?: NonNullable<SqlQueryable['explain']>;
  readonly #driverTx: SqlTransaction;

  constructor(driverTx: SqlTransaction, transaction: OpenTransaction) {
    this.#driverTx = driverTx;
    this.transaction = transaction;
    if (driverTx.explain !== undefined) this.explain = driverTx.explain.bind(driverTx);
  }

  query<Row = Record<string, unknown>>(request: SqlExecuteRequest): AsyncIterable<Row> {
    return this.#driverTx.query<Row>(request);
  }

  queryAll(request: SqlExecuteRequest): Promise<SqlQueryResult> | undefined {
    return this.#driverTx.queryAll?.(request);
  }

  execute(request: SqlExecuteRequest): Promise<SqlStatementStats> {
    return this.#driverTx.execute(request);
  }
}

export interface TransactionRuntime {
  route(driverTx: SqlTransaction, transaction: OpenTransaction): ActivityRoute;
  startActivity<K extends ClientActivityKind>(
    route: ActivityRoute,
    activity: StartActivity<K>,
  ): Promise<ActivityHandle<K>>;
  planContentHash(plan: HashablePlan, parent: ActivityParent): Promise<string>;
  startTransactionActivity(parent: ActivityParent): Promise<TransactionRun>;
  trackInFlight<T>(operation: () => Promise<T>): Promise<T>;
  register(connection: SqlConnection, transaction: OpenTransaction): void;
  unregister(connection: SqlConnection, transaction: OpenTransaction): void;
  onConnectionReleased(connection: SqlConnection, teardown: () => Promise<void>): void;
}

/** The key under which a driver transaction says what became of a `BEGIN` it held back for the first statement: `false` as long as it has not failed, `true` when it has, or `'unconfirmed'` when that statement may be stored all the same. A transaction whose `BEGIN` was not held back has nothing under it. It is a registered symbol, so that packages share it without exporting it, also when one is installed twice. */
const transactionStartFailed = Symbol.for('@prisma/transaction-start-failed');

function startFailure(driverTx: SqlTransaction): unknown {
  return Reflect.get(driverTx, transactionStartFailed);
}

class TransactionSettlement implements TransactionSettlementState {
  readonly logDroppedError: TransactionSettlementState['logDroppedError'];
  readonly abandon: TransactionSettlementState['abandon'];
  readonly #entry: StackEntry;
  readonly #isClosed: () => boolean;
  readonly #driverTx: SqlTransaction;

  constructor(
    entry: StackEntry,
    driverTx: SqlTransaction,
    transaction: Pick<TransactionSettlementState, 'logDroppedError' | 'abandon'> & {
      isClosed(): boolean;
    },
  ) {
    this.#entry = entry;
    this.#isClosed = transaction.isClosed;
    this.#driverTx = driverTx;
    this.logDroppedError = transaction.logDroppedError;
    this.abandon = transaction.abandon;
  }

  get closed(): boolean {
    return this.#isClosed();
  }

  get startFailed(): boolean {
    const failure = startFailure(this.#driverTx);
    return failure === true || failure === 'unconfirmed';
  }

  get committed(): boolean {
    return this.#entry.state === 'committed';
  }

  get rolledBack(): boolean {
    return this.#entry.state === 'rolled-back';
  }
}

abstract class TransactionBase
  implements
    RuntimeTransaction,
    ActivitySourceTarget,
    PreparedStatementQueryTarget,
    PreparedStatementExecuteTarget,
    SettledTransactionTarget
{
  abstract readonly signal: AbortSignal;
  readonly [activitySource]: ActivitySource;
  readonly [transactionSettlement]: TransactionSettlementState;
  protected readonly runtime: TransactionRuntime;
  protected readonly driverTx: SqlTransaction;
  protected readonly activity: TransactionRun;
  protected readonly stack: TransactionStack;
  protected readonly entry: StackEntry;
  protected readonly openTransaction: OpenTransaction;
  private readonly route: ActivityRoute;
  private readonly unanswered = new UnansweredStatements();
  private aStatementWasAnswered = false;

  constructor(
    runtime: TransactionRuntime,
    driverTx: SqlTransaction,
    activity: TransactionRun,
    stack: TransactionStack,
    entry: StackEntry,
  ) {
    this.runtime = runtime;
    this.driverTx = driverTx;
    this.activity = activity;
    this.stack = stack;
    this.entry = entry;
    this.openTransaction = {
      activity,
      assertAcceptsStatements: () => this.assertAcceptsStatements(),
      assertOpen: () => this.assertOpen(),
      connectionGivenUp: () => stack.end.reach(),
      isStarting: () => !this.aStatementWasAnswered && startFailure(driverTx) === false,
      beginStatement: () => {
        const answered = this.unanswered.begin();
        return () => {
          this.aStatementWasAnswered = true;
          answered();
        };
      },
      transactionBeneath: (parent) => this.transactionBeneath(parent),
    };
    this.route = runtime.route(driverTx, this.openTransaction);
    this[activitySource] = {
      startActivity: (clientActivity) => runtime.startActivity(this.route, clientActivity),
      planContentHash: (plan) => runtime.planContentHash(plan, activity),
    };
    this[transactionSettlement] = new TransactionSettlement(entry, driverTx, {
      isClosed: () => this.isClosed,
      logDroppedError: (error) => this.logDroppedError(error),
      abandon: async () => {
        stack.invalidate();
        await this.rollback().catch(() => undefined);
      },
    });
  }

  abstract get isClosed(): boolean;
  abstract assertOpen(): void;
  abstract commit(): Promise<void>;
  abstract rollback(): Promise<void>;
  protected abstract assertAcceptsStatements(): void;
  protected abstract get rootTransaction(): OuterTransaction;

  query<Row>(
    plan: (SqlExecutionPlan<unknown> | SqlQueryPlan<unknown>) & { readonly _row?: Row },
    options?: RuntimeExecuteOptions,
  ): AsyncIterableResult<Row> {
    return this.route.query<Row>(plan, { ...options });
  }

  execute(
    plan: SqlExecutionPlan<unknown> | SqlQueryPlan<unknown>,
    options?: RuntimeExecuteOptions,
  ): Promise<SqlStatementStats> {
    return this.route.execute(plan, { ...options });
  }

  [preparedStatementQuery]<Params, Row>(
    ps: PreparedStatement<Params, Row>,
    params: Params,
    options?: RuntimeExecuteOptions,
  ): AsyncIterableResult<Row> {
    return this.route.preparedQuery<Params, Row>(
      blindCast<
        PreparedStatementImpl<Params, Row>,
        'prepared statements are created by this runtime implementation'
      >(ps),
      params,
      { ...options },
    );
  }

  [preparedStatementExecute]<Params>(
    ps: PreparedExecution<Params>,
    params: Params,
    options?: RuntimeExecuteOptions,
  ): Promise<SqlStatementStats> {
    return this.route.preparedExecute<Params>(
      blindCast<
        PreparedExecutionImpl<Params>,
        'prepared statements are created by this runtime implementation'
      >(ps),
      params,
      { ...options },
    );
  }

  transaction(): Promise<RuntimeTransaction> {
    return this.transactionBeneath(this.activity);
  }

  private async transactionBeneath(parent: ActivityParent): Promise<RuntimeTransaction> {
    if (this.isClosed) throw transactionClosedError();
    this.assertAcceptsStatements();
    const name = this.stack.nextSavepointName();
    const entry: StackEntry = { name, activity: undefined, commitEnding: undefined, state: 'open' };
    this.stack.push(entry);
    let activity: TransactionRun;
    try {
      activity = await this.runtime.startTransactionActivity(parent);
    } catch (error) {
      this.stack.pop();
      throw error;
    }
    entry.activity = activity;
    let driverSavepoint: SqlTransaction;
    try {
      driverSavepoint = await this.runtime.trackInFlight(async () => {
        if (this.unanswered.active) await this.stack.end.orElse(this.unanswered.answered());
        this.assertOpen();
        if (this.stack.end.reached) throw transactionClosedError();
        return this.driverTx.savepoint(name);
      });
    } catch (error) {
      this.stack.pop();
      await activity.end({ by: 'rollback', outcome: 'failed', commitAttempted: false });
      throw error;
    }
    return new Savepoint(
      this.runtime,
      driverSavepoint,
      activity,
      this.stack,
      entry,
      this.rootTransaction,
    );
  }

  protected logDroppedError(error: unknown): void {
    try {
      this.activity.ctx.log.error({ event: 'middleware.activityEnded.error', error });
    } catch {
      // A failing logger must not replace the error the caller receives.
    }
  }
}

export class OuterTransaction extends TransactionBase {
  readonly signal: AbortSignal;
  private readonly controller = new AbortController();
  private readonly connection: SqlConnection;
  private readonly endTransactionWork: () => void;
  private readonly timeout: number | undefined;
  private readonly deadline: number;
  private closed = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private commitAttempted = false;

  constructor(
    runtime: TransactionRuntime,
    connection: SqlConnection,
    driverTx: SqlTransaction,
    activity: TransactionRun,
    endTransactionWork: () => void,
    timeout: number | undefined,
  ) {
    const entry: StackEntry = { name: undefined, activity, commitEnding: undefined, state: 'open' };
    super(runtime, driverTx, activity, new TransactionStack(), entry);
    this.stack.push(entry);
    this.signal = this.controller.signal;
    this.endTransactionWork = endTransactionWork;
    this.timeout = timeout;
    this.deadline = performance.now() + (timeout ?? Number.POSITIVE_INFINITY);
    this.connection = connection;
    runtime.register(connection, this.openTransaction);
    if (timeout !== undefined) {
      this.timer = setTimeout(() => this.expire(), timeout);
      runtime.onConnectionReleased(connection, () => this.releaseConnection());
    }
  }

  get isClosed(): boolean {
    return this.closed || this.stack.invalidated;
  }

  protected get rootTransaction(): OuterTransaction {
    return this;
  }

  assertOpen(): void {
    if (!this.closed && performance.now() >= this.deadline) this.expire();
    this.signal.throwIfAborted();
    if (this.isClosed) throw transactionClosedError();
  }

  protected assertAcceptsStatements(): void {
    if (this.stack.invalidated) throw transactionClosedError();
    if (!this.closed && this.stack.top !== this.entry) {
      throw transactionSuspendedError(this.stack);
    }
  }

  async commit(): Promise<void> {
    this.assertOpen();
    this.assertAcceptsStatements();
    this.stopDeadline();
    this.commitAttempted = true;
    this.stopAcceptingChildren();
    try {
      await this.runtime.trackInFlight(() => this.driverTx.commit());
    } catch (error) {
      this.endTransactionWork();
      await this.activity.end({ by: 'commit', outcome: 'failed' });
      throw error;
    }
    this.entry.state = 'committed';
    this.entry.commitEnding = this.activity.end({ by: 'commit', outcome: 'succeeded' });
    try {
      await this.entry.commitEnding;
    } finally {
      this.endTransactionWork();
    }
  }

  async rollback(): Promise<void> {
    if (this.stack.invalidated) return this.refuseInvalidatedRollback();
    if (this.stack.top !== this.entry && !this.signal.aborted) {
      throw transactionSuspendedError(this.stack);
    }
    this.stopDeadline();
    this.stopAcceptingChildren();
    if (this.entry.commitEnding !== undefined) {
      await this.entry.commitEnding.catch(() => undefined);
      throw transactionClosedError();
    }
    if (this.entry.state === 'rolled-back') return;
    try {
      await this.runtime.trackInFlight(() => this.driverTx.rollback());
    } catch (error) {
      this.endTransactionWork();
      await this.activity.end({
        by: 'rollback',
        outcome: 'failed',
        commitAttempted: this.mayHaveLanded,
      });
      throw error;
    }
    this.entry.state = 'rolled-back';
    try {
      await this.activity.end({
        by: 'rollback',
        outcome: 'succeeded',
        commitAttempted: this.mayHaveLanded,
      });
    } finally {
      this.endTransactionWork();
    }
  }

  /** Whether something of the transaction may be stored although it was not committed as it should be: its `COMMIT` was sent, or the driver couldn't confirm that its first statement ran inside it. */
  private get mayHaveLanded(): boolean {
    return this.commitAttempted || startFailure(this.driverTx) === 'unconfirmed';
  }

  private async refuseInvalidatedRollback(): Promise<void> {
    this.stopDeadline();
    this.stopAcceptingChildren();
    this.endTransactionWork();
    await this.activity.end({
      by: 'rollback',
      outcome: 'failed',
      commitAttempted: this.mayHaveLanded,
    });
    throw transactionClosedError();
  }

  private async releaseConnection(): Promise<void> {
    this.stopDeadline();
    this.stopAcceptingChildren();
    try {
      if (this.entry.state !== 'committed' && this.entry.state !== 'rolled-back') {
        this.entry.state = 'rolled-back';
        await this.activity.end({
          by: 'rollback',
          outcome: 'failed',
          commitAttempted: this.mayHaveLanded,
        });
      }
    } catch (error) {
      this.logDroppedError(error);
    } finally {
      this.endTransactionWork();
    }
  }

  private stopDeadline(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.closed = true;
  }

  private expire(): void {
    if (this.closed) return;
    this.stopDeadline();
    this.activity.stopAcceptingChildren();
    this.stack.end.reach();
    this.controller.abort(
      runtimeError('RUNTIME.TRANSACTION_TIMEOUT', 'Transaction callback exceeded its timeout', {
        timeout: this.timeout,
      }),
    );
  }

  private stopAcceptingChildren(): void {
    this.activity.stopAcceptingChildren();
    this.runtime.unregister(this.connection, this.openTransaction);
  }
}

class Savepoint extends TransactionBase {
  private readonly root: OuterTransaction;
  private ending = false;

  constructor(
    runtime: TransactionRuntime,
    driverTx: SqlTransaction,
    activity: TransactionRun,
    stack: TransactionStack,
    entry: StackEntry,
    root: OuterTransaction,
  ) {
    super(runtime, driverTx, activity, stack, entry);
    this.root = root;
  }

  get signal(): AbortSignal {
    return this.root.signal;
  }

  /** From the call of `commit()` or `rollback()` on, not from the database's answer: work accepted in between would run in the enclosing transaction. */
  get isClosed(): boolean {
    return this.ending || this.hasSettled;
  }

  private get hasSettled(): boolean {
    return this.root.isClosed || !this.stack.includes(this.entry);
  }

  protected get rootTransaction(): OuterTransaction {
    return this.root;
  }

  assertOpen(): void {
    this.root.assertOpen();
    if (this.isClosed) throw transactionClosedError();
  }

  protected assertAcceptsStatements(): void {
    if (this.isClosed) throw transactionClosedError();
    if (this.stack.top !== this.entry) throw transactionSuspendedError(this.stack);
  }

  async commit(): Promise<void> {
    this.assertAcceptsStatements();
    this.ending = true;
    try {
      await this.runtime.trackInFlight(() => this.driverTx.commit());
    } catch (error) {
      this.entry.state = 'commit-failed';
      throw error;
    }
    this.stack.pop();
    this.entry.state = 'committed';
    this.entry.commitEnding = this.activity.end({ by: 'release', outcome: 'succeeded' });
    await this.entry.commitEnding;
  }

  async rollback(): Promise<void> {
    if (this.entry.commitEnding !== undefined) {
      await this.entry.commitEnding.catch(() => undefined);
      throw transactionClosedError();
    }
    const commitAttempted = this.entry.state === 'commit-failed';
    if (this.hasSettled) {
      await this.activity.end({ by: 'rollback', outcome: 'failed', commitAttempted });
      throw transactionClosedError();
    }
    if (this.stack.top !== this.entry) throw transactionSuspendedError(this.stack);
    this.ending = true;
    try {
      await this.runtime.trackInFlight(() => this.driverTx.rollback());
    } catch (error) {
      this.stack.invalidate();
      await this.activity.end({ by: 'rollback', outcome: 'failed', commitAttempted });
      throw error;
    }
    this.stack.pop();
    this.entry.state = 'rolled-back';
    await this.activity.end({ by: 'rollback', outcome: 'succeeded', commitAttempted });
  }
}

export function transactionClosedError(): Error {
  return runtimeError(
    'RUNTIME.TRANSACTION_CLOSED',
    'Cannot use a transaction operation after the transaction has ended. This operation was not sent to the database. Consume query results and await execute calls inside the transaction callback.',
    {},
  );
}

export function savepointOptionsUnsupportedError(options: RuntimeTransactionOptions): Error {
  return runtimeError(
    'RUNTIME.SAVEPOINT_OPTIONS_UNSUPPORTED',
    'A transaction started inside a transaction is a savepoint, which has the isolation level and timeout of the transaction it is in; it takes no options.',
    { options },
  );
}

function openSavepointOf(stack: TransactionStack): StackEntry {
  const { top } = stack;
  invariant(top !== undefined, 'A transaction below the top of the stack has a savepoint above it');
  return top;
}

function transactionSuspendedError(stack: TransactionStack): Error {
  const open = openSavepointOf(stack);
  return runtimeError(
    'RUNTIME.TRANSACTION_SUSPENDED',
    `Savepoint ${open.name} is open on this transaction; commit or roll it back before using the transaction again.`,
    { savepointId: open.activity?.activity.id },
  );
}
