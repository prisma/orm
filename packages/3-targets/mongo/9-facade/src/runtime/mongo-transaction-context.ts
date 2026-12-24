import type {
  AsyncIterableResult,
  RuntimeExecuteOptions,
  RuntimeStatementStats,
} from '@internal/framework-components/runtime';
import type {
  AnyMongoTypeMaps,
  MongoContract,
  MongoContractWithTypeMaps,
} from '@internal/mongo-contract';
import type { MongoOrmClient, MongoQueryPlan, MongoRawClient } from '@internal/mongo-orm';
import { mongoOrm } from '@internal/mongo-orm';
import type { MongoRuntime, MongoRuntimeTransactionContext } from '@internal/mongo-runtime';
import { castAs } from '@internal/utils/casts';
import type { MongoStaticContext } from '../static/mongo-static';
import { type MongoPrepareMember, prepareMongoQuery } from './prepared-row-query';

/** The query members of a MongoDB client, which its transactions offer with the same types. */
export interface MongoQueryMembers<
  TContract extends MongoContractWithTypeMaps<MongoContract, AnyMongoTypeMaps>,
> extends MongoPrepareMember<TContract> {
  readonly orm: MongoOrmClient<TContract>;
  readonly mql: MongoStaticContext<TContract>['mql'];
  readonly raw: MongoRawClient<TContract>;
  readonly enums: MongoStaticContext<TContract>['enums'];
  /** Runs a plan from `mql` or `raw` and returns its rows. */
  query<Row>(plan: MongoQueryPlan<Row>, options?: RuntimeExecuteOptions): AsyncIterableResult<Row>;
  /** Runs an update or delete plan and resolves `affectedRows`: the documents an update matched, plus one it inserted with `upsert: true`, or the documents a delete removed. */
  execute(plan: MongoQueryPlan, options?: RuntimeExecuteOptions): Promise<RuntimeStatementStats>;
}

/**
 * What the callback of `db.transaction` receives. Everything run through it, and every prepared handle given it as target, belongs to the transaction. A function that takes part in its caller's transaction takes one as a parameter.
 */
export interface MongoTransactionContext<
  TContract extends MongoContractWithTypeMaps<MongoContract, AnyMongoTypeMaps>,
> extends MongoRuntimeTransactionContext,
    MongoQueryMembers<TContract> {}

/** Adds the client's members to the context the runtime's `transaction` passes. The context is the prototype, not spread, so that `invalidated` keeps reading the transaction's state. */
export function buildMongoTransactionContext<
  TContract extends MongoContractWithTypeMaps<MongoContract, AnyMongoTypeMaps>,
>(
  members: Pick<MongoStaticContext<TContract>, 'context' | 'mql' | 'raw' | 'enums'>,
  runtime: Pick<MongoRuntime, 'prepare'>,
  runtimeContext: MongoRuntimeTransactionContext,
): MongoTransactionContext<TContract> {
  const { context, mql, raw, enums } = members;
  const clientMembers: Omit<MongoQueryMembers<TContract>, 'query' | 'execute'> = {
    orm: mongoOrm<TContract>({ context, runtime: runtimeContext }),
    mql,
    raw,
    enums,
    prepare: (declaration, callback) => prepareMongoQuery(runtime, declaration, callback),
  };
  return Object.assign(
    castAs<MongoRuntimeTransactionContext>(Object.create(runtimeContext)),
    clientMembers,
  );
}
