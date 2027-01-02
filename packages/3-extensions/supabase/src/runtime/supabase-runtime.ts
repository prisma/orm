import type { Contract } from '@internal/contract/types';
import { AsyncIterableResult } from '@internal/framework-components/runtime';
import { Ea_PostgresRuntimeImpl, type PostgresRuntime } from '@internal/postgres/runtime';
import type { SqlStorage } from '@internal/sql-contract/types';
import type {
  SqlConnection,
  SqlQueryable,
  SqlStatementStats,
} from '@internal/sql-relational-core/ast';
import type { SqlExecutionPlan, SqlQueryPlan } from '@internal/sql-relational-core/plan';
import type { SqlOrmPlan } from '@internal/sql-relational-core/types';
import type {
  ActivityExecuteOptions,
  ActivityRoute,
  ActivitySourceTarget,
  Ea_PreparedStatementExecuteTarget,
  Ea_PreparedStatementQueryTarget,
  Ea_TransactionStartTarget,
  PreparedExecution,
  PreparedExecutionImpl,
  PreparedStatement,
  PreparedStatementImpl,
  RuntimeConnection,
  RuntimeQueryable,
  RuntimeTransaction,
  RuntimeTransactionOptions,
} from '@internal/sql-runtime';
import {
  activitySource,
  ea_createTransactionStart,
  ea_preparedStatementExecute,
  ea_preparedStatementQuery,
  ea_transactionStart,
  withTransaction,
} from '@internal/sql-runtime';
import { blindCast } from '@internal/utils/casts';
import type { SupabaseRole } from '../contract/roles';

export interface SupabaseRuntime extends PostgresRuntime {
  /** The operations of this runtime under `binding`: each statement runs on a session bound to the role. A transaction runs on a session from `connection()`, as `withTransaction` and the ORM open it. */
  forRole(binding: SupabaseRoleBinding): SupabaseRoleScope;
}

/** The operations of a Supabase runtime under one role. */
export interface SupabaseRoleScope
  extends RuntimeQueryable,
    Ea_PreparedStatementQueryTarget,
    Ea_PreparedStatementExecuteTarget {
  /** Opens a session bound to the role; the caller releases it. */
  connection(): Promise<RoleSession>;
}

type BoundSession = RoleSession &
  Ea_PreparedStatementQueryTarget &
  Ea_PreparedStatementExecuteTarget;

export interface SupabaseRoleBinding {
  readonly role: SupabaseRole;
  readonly claims?: Record<string, unknown>;
}

/**
 * A connection with a Supabase role already bound via session-scoped set_config.
 * Implements `RuntimeConnection` so it plugs into ORM scope machinery and `withTransaction`.
 */
export interface RoleSession extends RuntimeConnection {}

type RoleScopeBuilder = <C extends Contract<SqlStorage>>(
  runtime: () => SupabaseRuntimeImpl<C>,
  binding: SupabaseRoleBinding,
) => SupabaseRoleScope & ActivitySourceTarget;

// Assigned in the class's static block, which may call the runtime's private and protected methods.
let buildRoleScope: RoleScopeBuilder;

/**
 * The operations under `binding` of the runtime `runtime()` returns. Each operation calls `runtime()` when it runs, so a client can build its role scope before its runtime exists; when `runtime()` throws, the operation rejects. For the facade only; the package entry does not export it.
 */
export function roleScope<C extends Contract<SqlStorage>>(
  runtime: () => SupabaseRuntimeImpl<C>,
  binding: SupabaseRoleBinding,
): SupabaseRoleScope & ActivitySourceTarget {
  return buildRoleScope(runtime, binding);
}

export class SupabaseRuntimeImpl<
  TContract extends Contract<SqlStorage> = Contract<SqlStorage>,
> extends Ea_PostgresRuntimeImpl<TContract> {
  /**
   * Opens a raw connection and applies role + JWT claims via session-scoped set_config. On bind failure, destroys the connection before rethrowing — no leaked connections. Every operation of `forRole(binding)` runs on a session opened here.
   */
  async openRoleSession(binding: SupabaseRoleBinding): Promise<RoleSession> {
    return (await this.openRoleConnection(binding)).session;
  }

  private async openRoleConnection(
    binding: SupabaseRoleBinding,
    options?: Pick<ActivityExecuteOptions, 'activityParent'>,
  ): Promise<{
    readonly conn: SqlConnection;
    readonly session: BoundSession & Ea_TransactionStartTarget;
  }> {
    const parent = options?.activityParent;
    const conn = await this.ea_acquireRawConnection(options);

    try {
      await conn.execute({
        sql: 'SELECT set_config($1, $2, false)',
        params: ['role', binding.role],
      });
      await conn.execute({
        sql: 'SELECT set_config($1, $2, false)',
        params: ['request.jwt.claims', JSON.stringify(binding.claims ?? {})],
      });
    } catch (err) {
      await conn.destroy(err).catch(() => undefined);
      throw err;
    }

    const self = this;

    const session: RoleSession &
      Ea_TransactionStartTarget &
      ActivitySourceTarget &
      Ea_PreparedStatementQueryTarget &
      Ea_PreparedStatementExecuteTarget = {
      [ea_transactionStart]: ea_createTransactionStart(),
      [activitySource]: self.ea_connectionActivitySource(conn, () => session),
      query<Row>(
        plan: (SqlExecutionPlan<unknown> | SqlQueryPlan<unknown>) & { readonly _row?: Row },
        options?: ActivityExecuteOptions,
      ): AsyncIterableResult<Row> {
        return self.ea_queryAgainstQueryable<Row>(plan, conn, { ...options, scope: 'connection' });
      },
      execute(
        plan: SqlExecutionPlan<unknown> | SqlQueryPlan<unknown>,
        options?: ActivityExecuteOptions,
      ): Promise<SqlStatementStats> {
        return self.ea_executeStatisticsAgainstQueryable(plan, conn, {
          ...options,
          scope: 'connection',
        });
      },
      [ea_preparedStatementQuery]<Params, Row>(
        prepared: PreparedStatement<Params, Row>,
        params: Params,
        options?: ActivityExecuteOptions,
      ): AsyncIterableResult<Row> {
        return self.runPreparedQueryAgainstRoleQueryable(prepared, params, conn, options);
      },
      [ea_preparedStatementExecute]<Params>(
        prepared: PreparedExecution<Params>,
        params: Params,
        options?: ActivityExecuteOptions,
      ): Promise<SqlStatementStats> {
        return self.runPreparedExecuteAgainstRoleQueryable(prepared, params, conn, options);
      },

      async transaction(options?: RuntimeTransactionOptions): Promise<RuntimeTransaction> {
        return self.ea_beginTransactionOn(conn, session, parent, options);
      },

      /**
       * Resets all session-local config and the role (`RESET ALL` leaves `role` alone), then releases the connection back to the pool. If a reset fails, destroys the connection instead — pool-poisoning guarantee.
       */
      async release(): Promise<void> {
        try {
          await conn.execute({ sql: 'RESET ALL' });
          await conn.execute({ sql: 'RESET ROLE' });
          await conn.release();
        } catch (resetError) {
          await conn.destroy(resetError).catch(() => undefined);
        }
      },

      async destroy(reason?: unknown): Promise<void> {
        await conn.destroy(reason);
      },
    };

    return { conn, session };
  }

  forRole(binding: SupabaseRoleBinding): SupabaseRoleScope & ActivitySourceTarget {
    return buildRoleScope(() => this, binding);
  }

  static {
    buildRoleScope = (runtime, binding) => {
      const open = (options: ActivityExecuteOptions | undefined) => async () =>
        (await runtime().openRoleConnection(binding, options)).session;
      const scope: SupabaseRoleScope & ActivitySourceTarget = {
        query<Row>(
          plan: SqlOrmPlan<Row>,
          options?: ActivityExecuteOptions,
        ): AsyncIterableResult<Row> {
          return streamOnSession(open(options), (session) => session.query<Row>(plan, options));
        },
        execute(plan: SqlOrmPlan, options?: ActivityExecuteOptions): Promise<SqlStatementStats> {
          return executeOnSession(open(options), (session) => session.execute(plan, options));
        },
        [ea_preparedStatementQuery]<Params, Row>(
          statement: PreparedStatement<Params, Row>,
          params: Params,
          options?: ActivityExecuteOptions,
        ): AsyncIterableResult<Row> {
          return streamOnSession<Row>(open(options), (session) =>
            session[ea_preparedStatementQuery](statement, params, options),
          );
        },
        [ea_preparedStatementExecute]<Params>(
          statement: PreparedExecution<Params>,
          params: Params,
          options?: ActivityExecuteOptions,
        ): Promise<SqlStatementStats> {
          return executeOnSession(open(options), (session) =>
            session[ea_preparedStatementExecute](statement, params, options),
          );
        },
        connection: (options?: ActivityExecuteOptions) => open(options)(),
        [activitySource]: {
          startActivity: async (activity) =>
            runtime().ea_startActivityOnRoute(route, activity, undefined),
          planContentHash: async (plan) =>
            runtime().ea_planContentHashFor(plan, 'connection', undefined),
        },
      };
      // Each statement of a role-bound activity runs on a role session of its own, as a role-bound query does; its transaction holds one session until it settles.
      const route: ActivityRoute = {
        scope: 'connection',
        parent: () => undefined,
        runtimeWork: true,
        query: (plan, options) => scope.query(plan, options),
        execute: (plan, options) => scope.execute(plan, options),
        preparedQuery: (statement, params, options) =>
          scope[ea_preparedStatementQuery](statement, params, options),
        preparedExecute: (statement, params, options) =>
          scope[ea_preparedStatementExecute](statement, params, options),
        transaction: (parent, fn, options) => withTransaction(scope, fn, options, parent),
      };
      return scope;
    };
  }

  private runPreparedExecuteAgainstRoleQueryable<Params>(
    prepared: PreparedExecution<Params>,
    params: Params,
    queryable: SqlQueryable,
    options: ActivityExecuteOptions | undefined,
  ): Promise<SqlStatementStats> {
    return this.ea_runPreparedExecuteAgainstQueryable<Params>(
      blindCast<
        PreparedExecutionImpl<Params>,
        'SQL runtime prepare returns PreparedExecutionImpl instances for statistics plans'
      >(prepared),
      blindCast<Record<string, unknown>, 'Prepared params follow their declared record shape'>(
        params,
      ),
      queryable,
      { ...options, scope: 'connection' },
    );
  }

  private runPreparedQueryAgainstRoleQueryable<Params, Row>(
    prepared: PreparedStatement<Params, Row>,
    params: Params,
    queryable: SqlQueryable,
    options: ActivityExecuteOptions | undefined,
  ): AsyncIterableResult<Row> {
    return this.ea_runPreparedQueryAgainstQueryable<Params, Row>(
      blindCast<
        PreparedStatementImpl<Params, Row>,
        'SQL runtime prepare returns PreparedStatementImpl instances'
      >(prepared),
      blindCast<Record<string, unknown>, 'Prepared params follow their declared record shape'>(
        params,
      ),
      queryable,
      { ...options, scope: 'connection' },
    );
  }
}

// Opens a session when the stream is first read, releases it after the stream drains, and destroys it on a mid-stream error.
function streamOnSession<Row>(
  open: () => Promise<BoundSession>,
  rows: (session: BoundSession) => AsyncIterable<Row>,
): AsyncIterableResult<Row> {
  return new AsyncIterableResult(rowsOnSession(open, rows));
}

async function* rowsOnSession<Row>(
  open: () => Promise<BoundSession>,
  rows: (session: BoundSession) => AsyncIterable<Row>,
): AsyncGenerator<Row, void, unknown> {
  const session = await open();
  let errored = false;
  try {
    for await (const row of rows(session)) {
      yield row;
    }
  } catch (err) {
    errored = true;
    await session.destroy(err).catch(() => undefined);
    throw err;
  } finally {
    if (!errored) {
      await session.release();
    }
  }
}

async function executeOnSession(
  open: () => Promise<BoundSession>,
  run: (session: BoundSession) => Promise<SqlStatementStats>,
): Promise<SqlStatementStats> {
  const session = await open();
  try {
    const stats = await run(session);
    await session.release();
    return stats;
  } catch (err) {
    await session.destroy(err).catch(() => undefined);
    throw err;
  }
}
