import {
  type ActivityChild,
  type ActivityChildSlot,
  type ActivityFinalizedResult,
  type ActivityParent,
  type AnnotationValue,
  type AsyncIterableResult,
  type ClientActivity,
  type ClientActivityEnd,
  type ClientActivityKind,
  type OperationKind,
  type RuntimeExecuteOptions,
  rowsOnFirstRead,
  runtimeError,
  type StartActivity,
} from '@internal/framework-components/runtime';
import type { SqlStatementStats } from '@internal/sql-relational-core/ast';
import { ownQuery } from '@internal/sql-relational-core/family-wiring';
import type { SqlExecutionPlan, SqlQueryPlan } from '@internal/sql-relational-core/plan';
import type { RuntimeScope } from '@internal/sql-relational-core/types';
import { blindCast } from '@internal/utils/casts';
import {
  type ActivityExecuteOptions,
  type ActivityHandle,
  type ActivitySource,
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
import type { ActivityRoute, RuntimeTransactionOptions, TransactionContext } from './sql-runtime';

/** What the unobserved calls of a runtime share. */
export interface UnobservedCallHost {
  readonly route: ActivityRoute;
  /** Whether the rows of `route` may come under other names than their columns, as `queryNamed` asks for. */
  readonly namesColumns: boolean;
  readonly ctx: SqlMiddlewareContext;
  startBeneath<K extends ClientActivityKind>(
    activity: StartActivity<K>,
    parent: ActivityParent,
  ): Promise<ActivityHandle<K>>;
  planContentHash(plan: HashablePlan, parent: ActivityParent): Promise<string>;
}

const done: Promise<void> = Promise.resolve();
const noAnnotations: ReadonlyMap<string, AnnotationValue<unknown, OperationKind>> = new Map();

/**
 * A client activity on a runtime without middleware, which nothing can see: it has no hooks to run, so it keeps no record of what runs beneath it, only how much of it is open. It keeps every promise that a caller can notice: `close()` waits for it, what starts beneath it is admitted until it ends and refused from then on, and it refuses to end twice or before the work beneath it. `client-call-promises.test.ts` runs those promises for this form and for the full one.
 *
 * It is its own handle, activity and parent, and its functions are shared by all calls, because making those for each call was a fifth of our own time in a read of one row. So it must not be spread, and only our own ORM gets it, through `startOwnCall`.
 */
export class UnobservedCall<K extends ClientActivityKind>
  implements
    ActivityHandle<K>,
    ActivityParent,
    PreparedStatementQueryTarget,
    PreparedStatementExecuteTarget
{
  readonly intercepted: undefined = undefined;
  readonly kind: K;
  readonly #started: StartActivity<K>;
  readonly #host: UnobservedCallHost;
  readonly #endWork: () => void;
  #id: string | undefined = undefined;
  #contentHash: Promise<string> | undefined = undefined;
  #open = 0;
  #ended = false;

  constructor(started: StartActivity<K>, host: UnobservedCallHost, endWork: () => void) {
    this.kind = started.kind;
    this.#started = started;
    this.#host = host;
    this.#endWork = endWork;
  }

  get activity(): ClientActivity<K> {
    return this;
  }

  get id(): string {
    this.#id ??= crypto.randomUUID();
    return this.#id;
  }

  get annotations(): ClientActivity<K>['annotations'] {
    return this.#started.annotations ?? noAnnotations;
  }

  contentHash(): Promise<string> {
    this.#contentHash ??= this.#started.contentHash();
    return this.#contentHash;
  }

  get ctx(): SqlMiddlewareContext {
    return this.#host.ctx;
  }

  get [activitySource](): ActivitySource {
    return this;
  }

  get [ownQuery](): RuntimeScope['query'] | undefined {
    return this.#host.namesColumns ? UnobservedCall.prototype.query : undefined;
  }

  acceptsChildren(): boolean {
    return !this.#ended;
  }

  adopt(child: ActivityChild): ActivityChildSlot {
    this.#assertOpen();
    this.#open++;
    return new Slot(child, this);
  }

  /** What {@link adopt} gave a slot for has ended. */
  childEnded(): void {
    this.#open--;
  }

  startActivity<Nested extends ClientActivityKind>(
    activity: StartActivity<Nested>,
  ): Promise<ActivityHandle<Nested>> {
    try {
      this.#assertOpen();
    } catch (error) {
      return Promise.reject(error);
    }
    return this.#host.startBeneath(activity, this);
  }

  planContentHash(plan: HashablePlan): Promise<string> {
    return this.#host.planContentHash(plan, this);
  }

  query<Row>(
    plan: (SqlExecutionPlan<unknown> | SqlQueryPlan<unknown>) & { readonly _row?: Row },
    options?: RuntimeExecuteOptions,
  ): AsyncIterableResult<Row> {
    return rowsOnFirstRead(() => {
      this.#assertOpen();
      return this.#host.route.query<Row>(plan, this.#beneath(options));
    });
  }

  async execute(
    plan: SqlExecutionPlan<unknown> | SqlQueryPlan<unknown>,
    options?: RuntimeExecuteOptions,
  ): Promise<SqlStatementStats> {
    this.#assertOpen();
    return this.#host.route.execute(plan, this.#beneath(options));
  }

  [preparedStatementQuery]<Params, Row>(
    statement: PreparedStatement<Params, Row>,
    params: Params,
    options?: RuntimeExecuteOptions,
  ): AsyncIterableResult<Row> {
    return rowsOnFirstRead(() => {
      this.#assertOpen();
      return this.#host.route.preparedQuery<Params, Row>(
        blindCast<
          PreparedStatementImpl<Params, Row>,
          'prepared statements are created by this runtime implementation'
        >(statement),
        params,
        this.#beneath(options),
      );
    });
  }

  async [preparedStatementExecute]<Params>(
    statement: PreparedExecution<Params>,
    params: Params,
    options?: RuntimeExecuteOptions,
  ): Promise<SqlStatementStats> {
    this.#assertOpen();
    return this.#host.route.preparedExecute<Params>(
      blindCast<
        PreparedExecutionImpl<Params>,
        'prepared statements are created by this runtime implementation'
      >(statement),
      params,
      this.#beneath(options),
    );
  }

  inTransaction(): boolean {
    return false;
  }

  async transaction<R>(
    fn: (tx: TransactionContext) => PromiseLike<R>,
    options?: RuntimeTransactionOptions,
  ): Promise<R> {
    this.#assertOpen();
    return this.#host.route.transaction(this, fn, options);
  }

  end(_end: ClientActivityEnd<K>): Promise<void> {
    const { kind } = this;
    if (this.#ended) {
      return Promise.reject(
        runtimeError('RUNTIME.ACTIVITY_ALREADY_ENDED', `The '${kind}' activity has already ended`, {
          kind,
          id: this.id,
        }),
      );
    }
    const openChildren = this.#open;
    this.#ended = true;
    this.#endWork();
    if (openChildren === 0) return done;
    return Promise.reject(
      runtimeError(
        'RUNTIME.ACTIVITY_CHILDREN_OPEN',
        `The '${kind}' activity ended while ${openChildren} ${openChildren === 1 ? 'activity' : 'activities'} beneath it had not ended`,
        { kind, id: this.id, openChildren },
      ),
    );
  }

  #beneath(options: RuntimeExecuteOptions | undefined): ActivityExecuteOptions {
    return { ...options, activityParent: this };
  }

  #assertOpen(): void {
    if (!this.#ended) return;
    throw runtimeError(
      'RUNTIME.ACTIVITY_NOT_ACCEPTING_CHILDREN',
      `An activity was started beneath a '${this.kind}' activity that has ended`,
      { parentKind: this.kind, parentId: this.id },
    );
  }
}

/** How a statement, transaction or activity beneath an unobserved call reports to it. */
class Slot implements ActivityChildSlot {
  readonly #child: ActivityChild;
  readonly #call: { childEnded(): void };
  #ended = false;

  constructor(child: ActivityChild, call: { childEnded(): void }) {
    this.#child = child;
    this.#call = call;
  }

  statementFailed(): void {}

  transactionAcceptsChildren(): boolean {
    return true;
  }

  ended(own: ActivityFinalizedResult): Promise<void> {
    if (this.#ended) return done;
    this.#ended = true;
    this.#call.childEnded();
    return this.#child.finalize(own);
  }
}
