import type { MutationDefaults } from '@internal/framework-components/runtime';
import type { MongoContract } from '@internal/mongo-contract';
import type {
  MongoExecutionContext,
  MongoQueryExecutor,
} from '@internal/mongo-query-ast/execution';
import type { MongoCollectionContext } from '../src/collection';

const anyCodec = { get: () => undefined, has: () => true };
const noMutationDefaults: MutationDefaults = { applyMutationDefaults: () => [] };

/** An execution context with the given mutation defaults, over a contract without enums. Its codec lookup says that every codec is registered, and returns none. */
export function contextOf<TContract extends MongoContract>(
  contract: TContract,
  mutationDefaults: MutationDefaults = noMutationDefaults,
): MongoExecutionContext<TContract> {
  return {
    contract,
    codecs: anyCodec,
    applyMutationDefaults: (options) => mutationDefaults.applyMutationDefaults(options),
  };
}

/** A collection context over a contract without enums. */
export function collectionContext<TContract extends MongoContract>(
  contract: TContract,
  runtime: MongoQueryExecutor,
  mutationDefaults?: MutationDefaults,
): MongoCollectionContext<TContract> {
  return { context: contextOf(contract, mutationDefaults), runtime };
}
