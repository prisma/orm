import postgresAdapter from '@internal/adapter-postgres/runtime';
import type { Contract } from '@internal/contract/types';
import postgresDriver, { type PostgresPassword } from '@internal/driver-postgres/runtime';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { CollectionClasses, NoCollectionClasses } from '@internal/sql-orm-client';
import type { ClientRuntime, Runtime } from '@internal/sql-runtime';
import {
  createExecutionContext,
  createSqlExecutionStack,
  toRuntimeOptions,
} from '@internal/sql-runtime';
import postgresTarget from '@internal/target-postgres/runtime';
import { InvariantError } from '@internal/utils/invariant-error';
import type { Client, Pool } from 'pg';
import { postgresError } from '../errors';
import { validatePostgresContract } from '../static/contract-from-json';
import { buildPostgresStaticContext } from '../static/postgres-static';
import {
  connectWithBinding,
  type PostgresBinding,
  type PostgresBindingInput,
  postgresBindingRules,
  resolveOptionalPostgresBinding,
  resolvePostgresBinding,
} from './binding';
import {
  buildPostgresRuntimeBoundMembers,
  type PostgresLifecycleMembers,
  type PostgresQueryMembers,
  type PostgresRuntimeBoundMembers,
  type PostgresStaticMembers,
} from './postgres-members';
import {
  type PostgresExecutionOptions,
  type PostgresPoolOptions,
  toDriverCursorOptions,
  validateCursorOptions,
  validateTransactionOptions,
} from './postgres-options';
import { PostgresRuntimeImpl } from './postgres-runtime';
import type { PostgresTargetId } from './postgres-target-id';
import type { PostgresStackProvides } from './stack-capabilities';

export interface PostgresClient<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract> = NoCollectionClasses,
> extends PostgresQueryMembers<TContract, TCollections>,
    PostgresStaticMembers<TContract>,
    PostgresRuntimeBoundMembers<TContract, TCollections>,
    PostgresLifecycleMembers {
  connect(bindingInput?: PostgresBindingInput): Promise<ClientRuntime>;
}

export interface PostgresOptionsBase extends PostgresExecutionOptions {
  readonly poolOptions?: PostgresPoolOptions;
}

export type PostgresBindingOptions =
  | {
      readonly url: string;
      readonly password?: PostgresPassword;
      readonly binding?: never;
      readonly pg?: never;
    }
  | {
      readonly binding?: PostgresBinding;
      readonly url?: string;
      readonly pg?: Pool | Client;
      readonly password?: never;
    };

export type PostgresOptions<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract> = NoCollectionClasses,
> = PostgresBindingOptions &
  PostgresOptionsBase & {
    readonly contract: TContract;
    readonly collections?: TCollections;
  };

/**
 * Creates a lazy Postgres client. The client infers its contract type from `contract`: a value from
 * `contractFromJson` for an emitted contract, or a TypeScript-authored contract. A contract is
 * validated once, however many clients are built from it. The static query surfaces are available
 * at once; the pool is created on the first query or `connect()`.
 *
 * With `url`, or `binding: { kind: 'url', url }`, a `password` can log in where the url has none:
 * a string, or a function that returns the password or a promise of it, such as a short-lived IAM
 * token, which pg calls each time the pool opens a new connection and the server asks for a
 * password.
 *
 * @example
 * ```ts
 * import { contractFromJson } from '@prisma/orm-postgres/static';
 * import postgres from '@prisma/orm-postgres/runtime';
 * import type { Contract } from './contract.d';
 * import contractJson from './contract.json' with { type: 'json' };
 *
 * export const contract = contractFromJson<Contract>(contractJson);
 * export const db = postgres({ contract, url: process.env['DATABASE_URL']! });
 * ```
 */
export default function postgres<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract> = NoCollectionClasses,
>(
  options: PostgresOptions<TContract, TCollections> & PostgresStackProvides<TContract>,
): PostgresClient<TContract, TCollections> {
  const cursor = validateCursorOptions(options.cursor, 'postgres');
  const transactionOptions = validateTransactionOptions(options.transactionOptions);
  const contract = validatePostgresContract(options.contract);
  let binding = resolveOptionalPostgresBinding(options, postgresBindingRules);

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
  const {
    sql,
    raw: rawSqlTag,
    enums,
    nativeEnums,
    toSql,
    fragment,
  } = buildPostgresStaticContext<TContract>(contract, context, stack);

  let runtimeInstance: Runtime | undefined;
  let runtimeDriver: { connect(binding: unknown): Promise<void> } | undefined;
  let driverConnected = false;
  let connectPromise: Promise<void> | undefined;
  let backgroundConnectError: unknown;
  let closePromise: Promise<void> | undefined;

  const closedError = () =>
    postgresError('DRIVER.NOT_CONNECTED', 'Postgres client is closed', {
      why: 'close() was called on this client.',
      nextActions: [{ kind: 'user-choice', label: 'Create a new postgres(...) client.' }],
      meta: { extension: 'postgres' },
    });

  const connectDriver = async (resolvedBinding: PostgresBinding): Promise<void> => {
    if (driverConnected) return;
    if (!runtimeDriver) throw new InvariantError('Postgres runtime driver missing');
    if (connectPromise) return connectPromise;
    connectPromise = connectWithBinding(runtimeDriver, resolvedBinding, options)
      .then(() => {
        driverConnected = true;
      })
      .catch((err: unknown) => {
        backgroundConnectError = err;
        connectPromise = undefined;
        throw err;
      });
    return connectPromise;
  };

  const getRuntime = (): Runtime => {
    if (closePromise !== undefined) {
      throw closedError();
    }

    if (backgroundConnectError !== undefined) {
      throw backgroundConnectError;
    }

    if (runtimeInstance) {
      return runtimeInstance;
    }

    const adapter = stack.adapter.create(stack);
    const driverDescriptor = stack.driver;

    const driver = driverDescriptor.create({
      cursor: toDriverCursorOptions(cursor),
    });
    runtimeDriver = driver;
    // A client is shared by many callers, so its runtime stops admitting work when close() is called.
    const runtime = new PostgresRuntimeImpl({
      context,
      adapter,
      driver,
      ...toRuntimeOptions(options),
      closeRefusal: 'at-once',
    });
    runtimeInstance = runtime;
    if (binding !== undefined) {
      void connectDriver(binding).catch(() => undefined);
    }

    return runtime;
  };

  // Once connected, the runtime's close starts in the same call as close(), so the runtime's idle wait is measured from the caller's close().
  // The runtime closes its driver, which ends only a pool it owns; a pool or client the caller
  // passed in stays open.
  const closeRuntime = async (): Promise<void> => {
    if (!driverConnected) {
      await connectPromise?.catch(() => undefined);
    }
    await runtimeInstance?.close();
  };

  const runtimeBoundMembers = buildPostgresRuntimeBoundMembers<TContract, TCollections>({
    context,
    collections: options.collections,
    sql,
    raw: rawSqlTag,
    enums,
    nativeEnums,
    toSql,
    getRuntime,
    getRuntimeForWork: getRuntime,
    transactionOptions,
  });

  return {
    sql,
    ...runtimeBoundMembers,
    enums,
    nativeEnums,
    raw: rawSqlTag,
    toSql,
    fragment,
    context,
    contract,
    stack,

    async connect(bindingInput) {
      if (closePromise !== undefined) {
        throw closedError();
      }

      if (driverConnected || connectPromise) {
        if (bindingInput !== undefined) {
          throw postgresError('DRIVER.ALREADY_CONNECTED', 'Postgres client is already bound', {
            why: 'connect() was given options after the client was bound to a database.',
            nextActions: [
              {
                kind: 'user-choice',
                label:
                  'Call connect() without options, or create a new client for another database.',
              },
            ],
            meta: { extension: 'postgres' },
          });
        }
        const runtime = getRuntime();
        await connectPromise;
        if (closePromise !== undefined) throw closedError();
        return runtime;
      }

      if (bindingInput !== undefined) {
        binding = resolvePostgresBinding(bindingInput);
      }

      if (binding === undefined) {
        throw postgresError(
          'RUNTIME.BINDING_MISSING',
          'Postgres binding not configured. Pass url/pg/binding to postgres(...) or call db.connect({ ... }).',
          { meta: { extension: 'postgres' } },
        );
      }

      const runtime = getRuntime();
      if (driverConnected) {
        return runtime;
      }

      await connectDriver(binding);
      if (closePromise !== undefined) throw closedError();
      return runtime;
    },

    close(): Promise<void> {
      closePromise ??= closeRuntime();
      return closePromise;
    },

    [Symbol.asyncDispose](): Promise<void> {
      return this.close();
    },
  };
}
