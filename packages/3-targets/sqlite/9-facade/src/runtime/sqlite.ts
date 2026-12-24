import { AsyncLocalStorage } from 'node:async_hooks';
import { realpathSync } from 'node:fs';
import { basename, dirname, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import sqliteAdapter from '@internal/adapter-sqlite/runtime';
import { type Contract, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import type { SqliteBinding } from '@internal/driver-sqlite/runtime';
import sqliteDriver from '@internal/driver-sqlite/runtime';
import { createRawLane, sql as sqlBuilder } from '@internal/sql-builder/runtime';
import type { Db, RawLane } from '@internal/sql-builder/types';
import type { ExtractCodecTypes, SqlStorage } from '@internal/sql-contract/types';
import {
  type CollectionClasses,
  type FragmentMember,
  fragmentMember,
  type NoCollectionClasses,
  orm as ormBuilder,
  type PreparedFrom,
  type PrepareMember,
  prepareQuery,
} from '@internal/sql-orm-client';
import type { CodecTypesBase, RawCodecInferer } from '@internal/sql-relational-core/expression';
import type { Preparable, SqlQueryPlan } from '@internal/sql-relational-core/plan';
import type { RuntimeScope } from '@internal/sql-relational-core/types';
import type {
  BindSiteParams,
  ClientRuntime,
  Declaration,
  ExecutionContext,
  InteractiveTransactionsListed,
  ParamsFromDeclaration,
  Runtime,
  SqlExecutionOptions,
  SqlExecutionStackWithDriver,
  ToSqlMember,
  TransactionContext,
} from '@internal/sql-runtime';
import {
  activitySource,
  assertInteractiveTransactionsListed,
  createExecutionContext,
  createSqlExecutionStack,
  delegatingActivitySource,
  delegatingRuntime,
  toRuntimeOptions,
  withTransaction,
  withTransactionMembers,
} from '@internal/sql-runtime';
import sqliteTarget from '@internal/target-sqlite/runtime';
import { assertDefined } from '@internal/utils/assertions';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { sqliteError } from '../errors';
import { validateSqliteContract } from '../static/contract-from-json';
import { buildSqliteStaticContext, type SqliteStaticContext } from '../static/sqlite-static';
import { resolveOptionalSqliteBinding, resolveSqliteBinding } from './binding';
import { SqliteRuntimeImpl } from './sqlite-runtime';
import type { SqliteStackProvides } from './stack-capabilities';
import { type SqliteTransactionOptions, validateTransactionOptions } from './transaction-options';

export type SqliteTargetId = 'sqlite';

type TransactionQueueKey = string | symbol;

const sharedTransactionQueues = new Map<string, Promise<unknown>>();
const activeTransactionQueueKeys = new AsyncLocalStorage<ReadonlySet<TransactionQueueKey>>();

function canonicalizePath(filePath: string): string {
  try {
    return realpathSync.native(filePath);
  } catch {
    const trailingSegments: string[] = [];
    let current = filePath;
    while (true) {
      const parent = dirname(current);
      if (parent === current) {
        return resolvePath(filePath);
      }
      trailingSegments.unshift(basename(current));
      current = parent;
      try {
        return resolvePath(realpathSync.native(current), ...trailingSegments);
      } catch {
        // Walk up until an existing ancestor directory can be canonicalized.
      }
    }
  }
}

function decodeFileUriComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function resolveDatabaseQueueKey(binding: { readonly path: string } | undefined): string | null {
  if (!binding) return null;
  const rawPath = binding.path;
  if (!rawPath || rawPath === ':memory:') {
    return null;
  }

  let filePath = rawPath;
  if (filePath.startsWith('file:')) {
    const queryOrFragmentIndex = filePath.search(/[?#]/);
    const uriWithoutQuery =
      queryOrFragmentIndex >= 0 ? filePath.slice(0, queryOrFragmentIndex) : filePath;
    const queryIndex = filePath.indexOf('?');
    const fragmentIndex = filePath.indexOf('#');
    const hasQuery = queryIndex >= 0 && (fragmentIndex < 0 || queryIndex < fragmentIndex);
    const queryString = hasQuery
      ? filePath.slice(queryIndex + 1, fragmentIndex >= 0 ? fragmentIndex : undefined)
      : '';
    const isMemoryMode = hasQuery && new URLSearchParams(queryString).get('mode') === 'memory';
    if (isMemoryMode || uriWithoutQuery === 'file:' || uriWithoutQuery === 'file::memory:') {
      return null;
    }

    if (uriWithoutQuery.startsWith('file:/')) {
      try {
        filePath = fileURLToPath(uriWithoutQuery);
      } catch {
        filePath = decodeFileUriComponent(
          uriWithoutQuery.startsWith('file://')
            ? uriWithoutQuery.slice('file://'.length)
            : uriWithoutQuery.slice('file:'.length),
        );
      }
    } else {
      filePath = decodeFileUriComponent(uriWithoutQuery.slice('file:'.length));
    }

    if (!filePath || filePath === ':memory:') {
      return null;
    }
  }

  return canonicalizePath(filePath);
}
type OrmClient<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract>,
> = ReturnType<typeof ormBuilder<TContract, TCollections>>;

type UnboundSql<TContract extends Contract<SqlStorage>> =
  Db<TContract>[typeof UNBOUND_NAMESPACE_ID];
type UnboundOrm<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract>,
> = OrmClient<TContract, TCollections>[typeof UNBOUND_NAMESPACE_ID];

/** The models of SQLite's single namespace. */
export type SqliteOrm<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract> = NoCollectionClasses,
> = UnboundOrm<TContract, TCollections>;

function sqliteOrm<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract>,
>(orm: OrmClient<TContract, TCollections>): SqliteOrm<TContract, TCollections> {
  const namespace = orm[UNBOUND_NAMESPACE_ID];
  assertDefined(namespace, 'the unbound namespace always exists on a sqlite builder output');
  return blindCast<
    SqliteOrm<TContract, TCollections>,
    'OrmClient<TContract> indexed by a literal key widens NsId to string; Collection is invariant in NsId via row/mutation-input types, so the indexed-access type cannot be proven to match the literal-keyed OrmNamespace without this cast'
  >(namespace);
}

/** The query members of a SQLite client, which its transactions offer with the same types. */
export interface SqliteQueryMembers<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract> = NoCollectionClasses,
> extends PrepareMember<TContract>,
    FragmentMember<TContract>,
    RuntimeScope,
    ToSqlMember {
  readonly sql: UnboundSql<TContract>;
  readonly orm: SqliteOrm<TContract, TCollections>;
  readonly raw: RawLane<TContract>;
}

export interface SqliteTransactionContext<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract> = NoCollectionClasses,
> extends TransactionContext,
    SqliteQueryMembers<TContract, TCollections> {
  readonly enums: SqliteStaticContext<TContract>['enums'];
  transaction<R>(
    fn: (tx: SqliteTransactionContext<TContract, TCollections>) => PromiseLike<R>,
  ): Promise<R>;
}

/** The callback `transaction()` runs. For a contract that does not list interactive transactions, no callback satisfies it, and the type error names the capability. */
export type SqliteTransactionCallback<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract>,
  R,
> = ((tx: SqliteTransactionContext<TContract, TCollections>) => PromiseLike<R>) &
  InteractiveTransactionsListed<TContract>;

export interface SqliteStaticMembers<TContract extends Contract<SqlStorage>>
  extends SqliteStaticContext<TContract> {
  readonly stack: SqlExecutionStackWithDriver<SqliteTargetId>;
}

export interface SqliteClient<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract> = NoCollectionClasses,
> extends SqliteQueryMembers<TContract, TCollections>,
    SqliteStaticMembers<TContract> {
  connect(bindingInput?: { readonly path: string }): Promise<ClientRuntime>;
  runtime(): ClientRuntime;
  transaction<R>(
    fn: SqliteTransactionCallback<TContract, TCollections, R>,
    options?: SqliteTransactionOptions,
  ): Promise<R>;
  close(): Promise<void>;
  [Symbol.asyncDispose](): Promise<void>;
}

interface SqliteTransactionMembersOptions<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract>,
> {
  readonly context: ExecutionContext<TContract>;
  readonly collections: TCollections | undefined;
  readonly rawCodecInferer: RawCodecInferer;
  readonly enums: SqliteStaticContext<TContract>['enums'];
  readonly toSql: ToSqlMember['toSql'];
  readonly prepareRuntime: Pick<Runtime, 'prepare'>;
}

/**
 * Builds the members of a SQLite transaction over `txCtx`, so every statement they run goes through the transaction. Preparing sends nothing to the database, so `prepare` uses `prepareRuntime`; the prepared statement runs on the queryable it is given.
 */
function buildSqliteTransactionMembers<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract>,
>(
  options: SqliteTransactionMembersOptions<TContract, TCollections>,
  txCtx: TransactionContext,
): Omit<SqliteTransactionContext<TContract, TCollections>, keyof TransactionContext> {
  const { context, collections, rawCodecInferer, enums, toSql, prepareRuntime } = options;
  const sqlNamespace = sqlBuilder<TContract>({ context, rawCodecInferer })[UNBOUND_NAMESPACE_ID];
  assertDefined(sqlNamespace, 'the unbound namespace always exists on a sqlite builder output');
  return {
    sql: blindCast<
      UnboundSql<TContract>,
      'Db<TContract> indexed by a literal key widens NsId to string; TableProxy is invariant in NsId via insert()/update() parameter positions, so the indexed-access type cannot be proven to match the literal-keyed Namespace without this cast'
    >(sqlNamespace),
    orm: sqliteOrm(
      ormBuilder<TContract, TCollections>({
        runtime: {
          query(plan) {
            return txCtx.query(plan);
          },
          execute(plan) {
            return txCtx.execute(plan);
          },
          [activitySource]: delegatingActivitySource(() => txCtx),
        },
        context,
        ...ifDefined('collections', collections),
      }),
    ),
    raw: createRawLane<TContract>({ context, rawCodecInferer }),
    enums,
    toSql,
    prepare(declaration, callback) {
      return prepareQuery(prepareRuntime, declaration, callback);
    },
    ...fragmentMember<TContract>(),
  };
}

export interface SqliteOptionsBase extends SqlExecutionOptions<SqliteTargetId> {
  readonly transactionOptions?: SqliteTransactionOptions | undefined;
}

export type SqliteOptions<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract> = NoCollectionClasses,
> = SqliteOptionsBase & {
  readonly contract: TContract;
  readonly collections?: TCollections;
  readonly path?: string;
};

/**
 * Creates a lazy SQLite client. The client infers its contract type from `contract`: a value from
 * `contractFromJson` for an emitted contract, or a TypeScript-authored contract. A contract is
 * validated once, however many clients are built from it. The database opens on the first query
 * or `connect()`.
 *
 * @example
 * ```ts
 * import { contractFromJson } from '@prisma/orm-sqlite/static';
 * import sqlite from '@prisma/orm-sqlite/runtime';
 * import type { Contract } from './contract.d';
 * import contractJson from './contract.json' with { type: 'json' };
 *
 * export const contract = contractFromJson<Contract>(contractJson);
 * export const db = sqlite({ contract, path: './dev.db' });
 * ```
 */
export default function sqlite<
  TContract extends Contract<SqlStorage>,
  TCollections extends CollectionClasses<TContract> = NoCollectionClasses,
>(
  options: SqliteOptions<TContract, TCollections> & SqliteStackProvides<TContract>,
): SqliteClient<TContract, TCollections> {
  const transactionOptions = validateTransactionOptions(options.transactionOptions);
  const contract = validateSqliteContract(options.contract);
  let binding = resolveOptionalSqliteBinding(options);

  const stack = createSqlExecutionStack({
    target: sqliteTarget,
    adapter: sqliteAdapter,
    driver: sqliteDriver,
    extensions: options.extensions ?? [],
  });

  const context = createExecutionContext<TContract, SqliteTargetId>({
    contract,
    stack,
  });
  const {
    sql,
    raw: rawSqlTag,
    enums,
    toSql,
    fragment,
  }: SqliteStaticContext<TContract> = buildSqliteStaticContext<TContract>(contract, context, stack);

  let runtimeInstance: Runtime | undefined;
  let runtimeDriver:
    | { connect(binding: unknown): Promise<void>; close(): Promise<void> }
    | undefined;
  let driverConnected = false;
  let connectPromise: Promise<void> | undefined;
  let closePromise: Promise<void> | undefined;
  let backgroundConnectError: unknown;
  let closed = false;
  let localTransactionQueueTail: Promise<unknown> = Promise.resolve();
  const localTransactionQueueKey = Symbol('sqlite.localTransactionQueue');

  const closedError = () =>
    sqliteError('DRIVER.NOT_CONNECTED', 'SQLite client is closed', {
      meta: { extension: 'sqlite' },
    });

  const connectDriver = async (resolvedBinding: SqliteBinding): Promise<void> => {
    if (driverConnected) return;
    if (!runtimeDriver) throw new InvariantError('SQLite runtime driver missing');
    if (connectPromise) return connectPromise;
    connectPromise = runtimeDriver
      .connect(resolvedBinding)
      .then(() => {
        driverConnected = true;
      })
      .catch((err) => {
        backgroundConnectError = err;
        connectPromise = undefined;
        throw err;
      });
    return connectPromise;
  };

  const getRuntime = (): Runtime => {
    if (closed) {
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

    const driver = driverDescriptor.create();
    runtimeDriver = driver;
    if (binding !== undefined) {
      void connectDriver(binding).catch(() => undefined);
    }

    runtimeInstance = new SqliteRuntimeImpl({
      context,
      adapter,
      driver,
      ...toRuntimeOptions(options),
      closeRefusal: 'at-once',
    });

    return runtimeInstance;
  };

  const workRuntime = delegatingRuntime(getRuntime);

  const orm: SqliteOrm<TContract, TCollections> = sqliteOrm(
    ormBuilder<TContract, TCollections>({
      context,
      ...ifDefined('collections', options.collections),
      runtime: workRuntime,
    }),
  );

  function prepare<
    D extends Declaration<CT>,
    Q extends SqlQueryPlan | Preparable<unknown, unknown>,
    CT extends CodecTypesBase = ExtractCodecTypes<TContract>,
  >(
    declaration: D,
    callback: (params: BindSiteParams<D>) => Q,
  ): Promise<PreparedFrom<ParamsFromDeclaration<D, CT>, Q>> {
    return prepareQuery<D, Q, CT>(workRuntime, declaration, callback);
  }

  function buildTransactionContext(
    txCtx: TransactionContext,
  ): SqliteTransactionContext<TContract, TCollections> {
    return withTransactionMembers(txCtx, {
      ...buildSqliteTransactionMembers<TContract, TCollections>(
        {
          context,
          collections: options.collections,
          rawCodecInferer: stack.adapter.rawCodecInferer,
          enums,
          toSql,
          prepareRuntime: workRuntime,
        },
        txCtx,
      ),
      transaction: <R>(
        fn: (tx: SqliteTransactionContext<TContract, TCollections>) => PromiseLike<R>,
      ) => txCtx.transaction((nested) => fn(buildTransactionContext(nested))),
    });
  }

  return {
    sql,
    orm,
    enums,
    raw: rawSqlTag,
    toSql,
    fragment,
    context,
    contract,
    stack,
    query(plan, execOptions) {
      return workRuntime.query(plan, execOptions);
    },
    execute(plan, execOptions) {
      return workRuntime.execute(plan, execOptions);
    },
    async connect(bindingInput) {
      if (closed) {
        throw closedError();
      }

      if (driverConnected || connectPromise) {
        if (bindingInput !== undefined) {
          throw sqliteError('DRIVER.ALREADY_CONNECTED', 'SQLite client is already bound', {
            why: 'connect() was given options after the client was bound to a database.',
            fix: 'Call connect() without options, or create a new client for another database.',
            meta: { extension: 'sqlite' },
          });
        }
        const runtime = getRuntime();
        await connectPromise;
        if (closed) throw closedError();
        return runtime;
      }

      backgroundConnectError = undefined;

      if (bindingInput !== undefined) {
        binding = resolveSqliteBinding(bindingInput);
      }

      if (binding === undefined) {
        throw sqliteError(
          'RUNTIME.BINDING_MISSING',
          'SQLite binding not configured. Pass path to sqlite(...) or call db.connect({ path }).',
          { meta: { extension: 'sqlite' } },
        );
      }

      const runtime = getRuntime();
      if (driverConnected) {
        return runtime;
      }

      await connectDriver(binding);
      if (closed) throw closedError();
      return runtime;
    },
    runtime() {
      return getRuntime();
    },
    prepare,

    async transaction<R>(
      fn: (tx: SqliteTransactionContext<TContract, TCollections>) => PromiseLike<R>,
      localOptions?: SqliteTransactionOptions,
    ): Promise<R> {
      if (closed) {
        throw closedError();
      }
      assertInteractiveTransactionsListed(context.contract);
      const local = validateTransactionOptions(localOptions);
      const isolationLevel =
        local?.isolationLevel !== undefined
          ? local.isolationLevel
          : transactionOptions?.isolationLevel;
      const timeout = local?.timeout !== undefined ? local.timeout : transactionOptions?.timeout;

      // Serialize interactive transactions per database (process-local by canonical path,
      // or per-client for in-memory/unbound clients) so concurrent writers queue in async/await
      // instead of occupying libuv worker threads in SQLite's synchronous busy-handler (#29870).
      const queueKey = resolveDatabaseQueueKey(binding);
      const activeKey: TransactionQueueKey = queueKey ?? localTransactionQueueKey;
      const activeKeys = activeTransactionQueueKeys.getStore();

      const runTx = (): Promise<R> => {
        const nextKeys = new Set(activeKeys);
        nextKeys.add(activeKey);
        return activeTransactionQueueKeys.run(nextKeys, () =>
          withTransaction(workRuntime, (txCtx) => fn(buildTransactionContext(txCtx)), {
            isolationLevel,
            timeout,
          }),
        );
      };

      // A nested db.transaction() inside an active transaction callback on the same queue key
      // cannot await previousTail without deadlocking on its own outer transaction.
      if (activeKeys?.has(activeKey)) {
        return runTx();
      }

      const previousTail =
        queueKey !== null
          ? (sharedTransactionQueues.get(queueKey) ?? Promise.resolve())
          : localTransactionQueueTail;

      const txPromise = previousTail.then(runTx, runTx);
      const nextTail = txPromise.then(
        () => undefined,
        () => undefined,
      );

      if (queueKey !== null) {
        sharedTransactionQueues.set(queueKey, nextTail);
        void nextTail.then(() => {
          if (sharedTransactionQueues.get(queueKey) === nextTail) {
            sharedTransactionQueues.delete(queueKey);
          }
        });
      } else {
        localTransactionQueueTail = nextTail;
      }

      return txPromise;
    },

    close(): Promise<void> {
      if (closePromise) return closePromise;
      closed = true;
      const runtimeClosing = runtimeInstance?.close();
      closePromise = (async () => {
        await Promise.all([runtimeClosing, connectPromise?.catch(() => undefined)]);
        await runtimeDriver?.close();
      })();
      return closePromise;
    },

    [Symbol.asyncDispose](): Promise<void> {
      return this.close();
    },
  };
}
