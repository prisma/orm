import mongoRuntimeAdapter from '@internal/adapter-mongo/runtime';
import mongoRuntimeDriver, { type MongoBinding } from '@internal/driver-mongo/runtime';
import {
  AsyncIterableResult,
  checkAborted,
  type RuntimeExecuteOptions,
  type RuntimeLog,
  type RuntimeMode,
} from '@internal/framework-components/runtime';
import type {
  AnyMongoTypeMaps,
  MongoContract,
  MongoContractWithTypeMaps,
} from '@internal/mongo-contract';
import type { MongoQueryPlan } from '@internal/mongo-orm';
import { mongoOrm } from '@internal/mongo-orm';
import type { MongoMiddleware, MongoRuntime } from '@internal/mongo-runtime';
import {
  createMongoExecutionStack,
  createMongoRuntime,
  type MongoExecutionContext,
  type MongoRuntimeDriverInstance,
  type MongoRuntimeExtensionDescriptor,
} from '@internal/mongo-runtime';
import mongoRuntimeTarget from '@internal/target-mongo/runtime';
import { ifDefined } from '@internal/utils/defined';
import { validateMongoContract } from '../static/contract-from-json';
import { buildMongoStaticContext } from '../static/mongo-static';
import {
  type MongoBindingInput,
  resolveMongoBinding,
  resolveOptionalMongoBinding,
} from './binding';
import { mongoError } from './mongo-errors';
import type { MongoTargetId } from './mongo-target-id';
import {
  buildMongoTransactionContext,
  type MongoQueryMembers,
  type MongoTransactionContext,
} from './mongo-transaction-context';
import { prepareMongoQuery } from './prepared-row-query';

/**
 * A MongoDB client. The first statement or transaction connects it. `prepare` opens no connection, so a client with no binding can prepare; run the handle against `await db.runtime()`, or against `tx` in a transaction. Declarations are checked against the contract's codec types.
 */
export interface MongoClient<
  TContract extends MongoContractWithTypeMaps<MongoContract, AnyMongoTypeMaps>,
> extends MongoQueryMembers<TContract> {
  readonly contract: TContract;
  readonly context: MongoExecutionContext<TContract>;
  /**
   * Runs `fn` in a transaction. Stores everything sent through `tx` when `fn` returns, and resolves with its result. When `fn` throws, nothing is stored and the call rejects with that error. Statements sent through the client itself are not part of the transaction.
   *
   * `fn` runs once. A statement that fails after it was sent ends the transaction, also when `fn` catches the error. Needs a replica set or a sharded cluster.
   *
   * When the commit fails, the call rejects with `RUNTIME.TRANSACTION_COMMIT_FAILED`. Nothing was stored if its `cause` has the code `DRIVER.TRANSACTION_ROLLED_BACK`; with any other `cause` the transaction may have been stored, so read the data before running it again.
   */
  transaction<R>(fn: (tx: MongoTransactionContext<TContract>) => PromiseLike<R>): Promise<R>;
  connect(bindingInput?: MongoBindingInput): Promise<MongoRuntime>;
  runtime(): Promise<MongoRuntime>;
  close(): Promise<void>;
  [Symbol.asyncDispose](): Promise<void>;
}

export interface MongoOptionsBase {
  readonly extensions?: readonly MongoRuntimeExtensionDescriptor<MongoTargetId>[];
  readonly mode?: RuntimeMode;
  /**
   * Optional middleware chain applied to every Mongo execution.
   */
  readonly middleware?: readonly MongoMiddleware[];
  /** Receives the runtime's events. Without it, warnings and errors go to the console and debug events are dropped. */
  readonly log?: RuntimeLog;
}

export interface MongoBindingOptions {
  readonly binding?: MongoBinding;
  readonly url?: string;
  readonly uri?: string;
  readonly dbName?: string;
  readonly mongoClient?: import('mongodb').MongoClient;
}

export type MongoOptions<
  TContract extends MongoContractWithTypeMaps<MongoContract, AnyMongoTypeMaps>,
> = MongoBindingOptions &
  MongoOptionsBase & {
    readonly contract: TContract;
  };

/**
 * Creates a lazy Mongo client. The client infers its contract type from `contract`: a value from
 * `contractFromJson` for an emitted contract, or a TypeScript-authored contract. A contract is
 * validated once, however many clients are built from it. The `orm`, `mql` and `raw` surfaces are
 * available at once; the driver connects on the first query or `connect()`.
 *
 * @example
 * ```ts
 * import { contractFromJson } from '@prisma/orm-mongo/static';
 * import mongo from '@prisma/orm-mongo/runtime';
 * import type { Contract } from './contract.d';
 * import contractJson from './contract.json' with { type: 'json' };
 *
 * export const contract = contractFromJson<Contract>(contractJson);
 * export const db = mongo({ contract, url: process.env['MONGODB_URL']! });
 * ```
 */
export default function mongo<
  TContract extends MongoContractWithTypeMaps<MongoContract, AnyMongoTypeMaps>,
>(options: MongoOptions<TContract>): MongoClient<TContract> {
  const contract = validateMongoContract(options.contract);
  let binding = resolveOptionalMongoBinding(options);

  const stack = createMongoExecutionStack({
    target: mongoRuntimeTarget,
    adapter: mongoRuntimeAdapter,
    driver: mongoRuntimeDriver,
    extensions: options.extensions ?? [],
  });
  const { context, mql, enums, raw } = buildMongoStaticContext<TContract>(contract, stack);

  // Single source of truth for the lifecycle. `runtimePromise` is the in-flight
  // or settled build; `closed` is the terminal state set by `close()`. A failed
  // build resets `runtimePromise` so a retry is possible (see test).
  let runtimePromise: Promise<MongoRuntime> | undefined;
  let closed = false;
  let runtimeInstance:
    | { readonly runtime: MongoRuntime; readonly driver: MongoRuntimeDriverInstance }
    | undefined;

  const closedError = () => mongoError('DRIVER.NOT_CONNECTED', 'Mongo client is closed');

  // The runtime is created before the driver connects, as in postgres(), so a runtime that cannot be built opens no connection. The runtime owns the driver and closes it.
  const createRuntime = () => {
    if (runtimeInstance !== undefined) return runtimeInstance;
    const driver = stack.driver.create();
    const runtime = createMongoRuntime({
      context,
      adapter: stack.adapter.create(stack),
      driver,
      ...ifDefined('mode', options.mode),
      ...ifDefined('middleware', options.middleware),
      ...ifDefined('log', options.log),
    });
    runtimeInstance = { runtime, driver };
    return runtimeInstance;
  };

  const buildRuntime = async (resolvedBinding: MongoBinding): Promise<MongoRuntime> => {
    const { runtime, driver } = createRuntime();
    await driver.connect(resolvedBinding);
    return runtime;
  };

  const getRuntime = (): Promise<MongoRuntime> => {
    if (closed) {
      return Promise.reject(closedError());
    }
    if (runtimePromise !== undefined) {
      return runtimePromise;
    }
    if (binding === undefined) {
      return Promise.reject(
        mongoError(
          'RUNTIME.BINDING_MISSING',
          'Mongo binding not configured. Pass url/uri+dbName/mongoClient+dbName/binding to mongo(...) or call db.connect({ ... }).',
        ),
      );
    }
    runtimePromise = buildRuntime(binding).catch((err) => {
      // Reset so a later connect()/runtime() can retry rather than always
      // re-throwing the cached failure.
      runtimePromise = undefined;
      throw err;
    });
    return runtimePromise;
  };

  function query<Row>(
    plan: MongoQueryPlan<Row>,
    options?: RuntimeExecuteOptions,
  ): AsyncIterableResult<Row> {
    async function* iterate(): AsyncGenerator<Row, void, unknown> {
      checkAborted(ifDefined('signal', options?.signal), 'stream');
      const runtime = await getRuntime();
      yield* runtime.query(plan, options);
    }
    return new AsyncIterableResult(iterate());
  }

  async function execute(plan: MongoQueryPlan, options?: RuntimeExecuteOptions) {
    checkAborted(ifDefined('signal', options?.signal), 'stream');
    const runtime = await getRuntime();
    return runtime.execute(plan, options);
  }

  const orm = mongoOrm<TContract>({
    context,
    runtime: { query, execute },
  });

  return {
    orm,
    mql,
    raw,
    query,
    execute,
    contract,
    enums,
    context,

    async transaction(fn) {
      const runtime = await getRuntime();
      return runtime.transaction((runtimeContext) =>
        fn(buildMongoTransactionContext({ context, mql, raw, enums }, runtime, runtimeContext)),
      );
    },

    async connect(bindingInput?: MongoBindingInput): Promise<MongoRuntime> {
      if (closed) {
        throw closedError();
      }
      if (runtimePromise !== undefined) {
        if (bindingInput !== undefined) {
          throw mongoError('DRIVER.ALREADY_CONNECTED', 'Mongo client is already bound', {
            why: 'connect() was given options after the client was bound to a database.',
            fix: 'Call connect() without options, or create a new client for another database.',
          });
        }
        const runtime = await runtimePromise;
        if (closed) throw closedError();
        return runtime;
      }
      if (bindingInput !== undefined) {
        binding = resolveMongoBinding(bindingInput);
      }
      if (binding === undefined) {
        throw mongoError(
          'RUNTIME.BINDING_MISSING',
          'Mongo binding not configured. Pass url/uri+dbName/mongoClient+dbName/binding to mongo(...) or call db.connect({ ... }).',
        );
      }
      const runtime = await getRuntime();
      if (closed) throw closedError();
      return runtime;
    },

    runtime(): Promise<MongoRuntime> {
      return getRuntime();
    },

    async prepare(declaration, callback) {
      if (closed) {
        throw closedError();
      }
      return prepareMongoQuery(createRuntime().runtime, declaration, callback);
    },

    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      await runtimePromise?.catch(() => undefined);
      // The runtime closes its driver, which closes a client it created from a URL and leaves a caller's mongoClient open.
      await runtimeInstance?.runtime.close();
    },

    [Symbol.asyncDispose](): Promise<void> {
      return this.close();
    },
  };
}
