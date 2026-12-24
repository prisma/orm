import type { MutationDefaults } from '@internal/framework-components/runtime';
import type { MongoContract } from '@internal/mongo-contract';
import type {
  MongoExecutionContext,
  MongoQueryExecutor,
} from '@internal/mongo-query-ast/execution';
import type { MongoCollectionContext, MongoOrmRuntime } from '../src/collection';

const noCodecs = { get: () => undefined, has: () => false };
const noMutationDefaults: MutationDefaults = { applyMutationDefaults: () => [] };

/** An execution context over a contract without enums, with no codecs and the given mutation defaults. */
export function contextOf<TContract extends MongoContract>(
  contract: TContract,
  mutationDefaults: MutationDefaults = noMutationDefaults,
): MongoExecutionContext<TContract> {
  return {
    contract,
    codecs: noCodecs,
    applyMutationDefaults: (options) => mutationDefaults.applyMutationDefaults(options),
  };
}

/** A collection context over a contract without enums. An executor that does not say otherwise is outside a transaction. */
export function collectionContext<TContract extends MongoContract>(
  contract: TContract,
  executor: MongoQueryExecutor & Partial<MongoOrmRuntime>,
  mutationDefaults?: MutationDefaults,
): MongoCollectionContext<TContract> {
  return {
    context: contextOf(contract, mutationDefaults),
    runtime: { inTransaction: () => false, ...executor },
  };
}
