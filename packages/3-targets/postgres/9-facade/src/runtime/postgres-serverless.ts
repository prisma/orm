import postgresAdapter from '@internal/adapter-postgres/runtime';
import type { Contract } from '@internal/contract/types';
import type { PostgresPassword } from '@internal/driver-postgres/runtime';
import postgresDriver, { createPgClient } from '@internal/driver-postgres/runtime';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { CollectionClasses, NoCollectionClasses } from '@internal/sql-orm-client';
import type { Runtime } from '@internal/sql-runtime';
import {
  createExecutionContext,
  createSqlExecutionStack,
  toRuntimeOptions,
} from '@internal/sql-runtime';
import postgresTarget from '@internal/target-postgres/runtime';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { redactDatabaseUrl } from '@internal/utils/redact-db-url';
import { suppressIdleConnectionErrors } from '@internal/utils/suppress-idle-connection-errors';
import { postgresError } from '../errors';
import { validatePostgresContract } from '../static/contract-from-json';
import { buildPostgresStaticContext } from '../static/postgres-static';
import { resolvePostgresUrlInput } from './binding';
import {
  buildPostgresRuntimeBoundMembers,
  type PostgresLifecycleMembers,
  type PostgresQueryMembers,
  type PostgresRuntimeBoundMembers,
  type PostgresStaticMembers,
} from './postgres-members';
import {
  DEFAULT_CONNECT_TIMEOUT_MILLIS,
  type PostgresExecutionOptions,
  toDriverCursorOptions,
  validateCursorOptions,
  validateTransactionOptions,
} from './postgres-options';
import { PostgresRuntimeImpl } from './postgres-runtime';
import type { PostgresTargetId } from './postgres-target-id';
import type { PostgresStackProvides } from './stack-capabilities';

export interface PostgresServerlessConnection<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract> = NoCollectionClasses,
> extends PostgresQueryMembers<TContract, TCollections>,
    PostgresStaticMembers<TContract>,
    PostgresRuntimeBoundMembers<TContract, TCollections>,
    PostgresLifecycleMembers {}

export interface PostgresServerlessClient<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract> = NoCollectionClasses,
> extends PostgresStaticMembers<TContract> {
  connect(binding: {
    readonly url: string;
    readonly password?: PostgresPassword;
  }): Promise<PostgresServerlessConnection<TContract, TCollections>>;
}

export interface PostgresServerlessOptionsBase extends PostgresExecutionOptions {}

export type PostgresServerlessOptions<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract> = NoCollectionClasses,
> = PostgresServerlessOptionsBase & {
  readonly contract: TContract;
  readonly collections?: TCollections;
};

function closedConnectionError() {
  return postgresError('DRIVER.NOT_CONNECTED', 'Postgres connection is closed', {
    why: 'close() was called on this connection, or the await using scope that held it has ended.',
    nextActions: [
      { kind: 'user-choice', label: 'Call connect({ url }) again to open a new connection.' },
    ],
    meta: { extension: 'postgres' },
  });
}

function connectionFailedError(url: string, cause: unknown) {
  return postgresError('DRIVER.CONNECTION_FAILED', 'Database connection failed', {
    why: cause instanceof Error ? cause.message : String(cause),
    nextActions: [
      {
        kind: 'user-choice',
        label:
          'Verify the database URL, ensure the database is reachable, and confirm credentials/permissions',
      },
    ],
    meta: { extension: 'postgres', ...redactDatabaseUrl(url) },
    cause,
  });
}

/**
 * Creates a serverless client for serverless and edge runtimes (Cloudflare Workers + Hyperdrive,
 * AWS Lambda, Vercel).
 *
 * The serverless client holds no database connection and has the static members. Each
 * `connect({ url })` opens one database connection, a fresh `pg.Client`, and returns a connection
 * with the members of a `postgres()` client except `connect`. `connect({ url, password })` logs in
 * with `password` where the url has none: a string, or a function that returns the password or a
 * promise of it, which pg calls on every `connect()` when the server asks for a password.
 * `connect()` rejects with `DRIVER.CONNECTION_FAILED`
 * when the database refuses the connection, rejects the credentials, does not answer within
 * 20 seconds, or the password function throws or rejects. Close the connection with `await using` or `close()`.
 *
 * The client infers its contract type from `contract` and validates it once, when the client is
 * created; connections reuse it. Each connection has its own runtime, so the signature check comes once per connection. The warning for a connection capability the driver lacks (`CONTRACT.CAPABILITIES_NOT_PROVIDED`) comes once per client, from its first `connect()`.
 *
 * @example
 * ```ts
 * const postgres = postgresServerless({ contract: contractFromJson<Contract>(contractJson) });
 *
 * export default {
 *   async fetch(_req: Request, env: Env): Promise<Response> {
 *     await using db = await postgres.connect({ url: env.HYPERDRIVE.connectionString });
 *     const users = await db.orm.public.User.all();
 *     return Response.json(users);
 *   },
 * };
 * ```
 */
export default function postgresServerless<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract> = NoCollectionClasses,
>(
  options: PostgresServerlessOptions<TContract, TCollections> & PostgresStackProvides<TContract>,
): PostgresServerlessClient<TContract, TCollections> {
  const cursor = validateCursorOptions(options.cursor, 'postgresServerless');
  const transactionOptions = validateTransactionOptions(options.transactionOptions);
  const contract = validatePostgresContract(options.contract);
  const stack = createSqlExecutionStack({
    target: postgresTarget,
    adapter: postgresAdapter,
    driver: postgresDriver,
    extensions: options.extensions ?? [],
  });

  const context = createExecutionContext<TContract, PostgresTargetId>({
    contract,
    stack,
  });
  const { sql, raw, enums, nativeEnums, toSql, fragment } = buildPostgresStaticContext<TContract>(
    contract,
    context,
    stack,
  );

  const buildRuntimeBoundMembers = (getRuntime: () => Runtime, getRuntimeForWork: () => Runtime) =>
    buildPostgresRuntimeBoundMembers<TContract, TCollections>({
      context,
      collections: options.collections,
      sql,
      raw,
      enums,
      nativeEnums,
      toSql,
      getRuntime,
      getRuntimeForWork,
      transactionOptions,
    });

  // The ORM checks the execution context when it is built. Building the members once here makes
  // a contract or extension the ORM rejects fail at the factory call, as it does for postgres().
  const noRuntime = (): never => {
    throw new InvariantError('The serverless client has no runtime');
  };
  buildRuntimeBoundMembers(noRuntime, noRuntime);

  const createConnection = (
    runtime: Runtime,
  ): PostgresServerlessConnection<TContract, TCollections> => {
    let closing: Promise<void> | undefined;
    const close = (): Promise<void> => {
      closing ??= runtime.close();
      return closing;
    };
    const runtimeBoundMembers = buildRuntimeBoundMembers(
      () => {
        if (closing !== undefined) {
          throw closedConnectionError();
        }
        return runtime;
      },
      () => runtime,
    );

    return {
      sql,
      raw,
      enums,
      nativeEnums,
      toSql,
      fragment,
      context,
      contract,
      stack,
      ...runtimeBoundMembers,
      close,
      [Symbol.asyncDispose]: close,
    };
  };

  let capabilitiesNotProvidedReported = false;

  return {
    sql,
    raw,
    enums,
    nativeEnums,
    toSql,
    fragment,
    context,
    stack,
    contract,

    async connect(binding) {
      const { url, password } = resolvePostgresUrlInput(binding);

      const driverDescriptor = stack.driver;

      const adapter = stack.adapter.create(stack);
      const driver = driverDescriptor.create({
        cursor: toDriverCursorOptions(cursor),
      });

      const pgClient = suppressIdleConnectionErrors(
        createPgClient(
          {
            connectionString: url,
            ...ifDefined('password', password),
            connectionTimeoutMillis: DEFAULT_CONNECT_TIMEOUT_MILLIS,
          },
          stack.target.sessionSettings ?? {},
        ),
      );
      await driver.connect({ kind: 'pgClient', client: pgClient, ownedByDriver: true });

      // Everything that can fail for a reason other than the database is built before the
      // database connection opens, so a failure here leaves nothing to close.
      // A connection belongs to one request, so its close admits work that continues that request.
      const runtime = new PostgresRuntimeImpl({
        context,
        adapter,
        driver,
        ...toRuntimeOptions(options),
        closeRefusal: 'when-idle',
        reportsCapabilitiesNotProvided: !capabilitiesNotProvidedReported,
      });
      capabilitiesNotProvidedReported = true;
      const connection = createConnection(runtime);

      try {
        const driverConnection = await driver.acquireConnection();
        await driverConnection.release();
      } catch (err) {
        await driver.close().catch(() => undefined);
        throw connectionFailedError(url, err);
      }

      return connection;
    },
  };
}
