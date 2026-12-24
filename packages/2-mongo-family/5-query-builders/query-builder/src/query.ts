import type { PlanMeta } from '@internal/contract/types';
import type {
  AnyMongoTypeMaps,
  CollectionName,
  MongoContract,
  MongoContractWithTypeMaps,
} from '@internal/mongo-contract';
import type {
  AnyMongoCommand,
  MongoExecutionContext,
  MongoQueryPlan,
} from '@internal/mongo-query-ast/execution';
import { blindCast } from '@internal/utils/casts';
import { contractError } from './contract-errors';
import type { ModelOf, StoresOneRootModel } from './root-model-types';
import { asMongoContract, type CollectionHandle, createCollectionHandle } from './state-classes';

/**
 * Public entry point of the query builder. `mongoQuery(...).from(collection)`
 * yields the root state of the three-state machine
 * (`CollectionHandle` → `FilteredCollection` → `PipelineChain`).
 *
 * `rawCommand(cmd)` is the escape hatch for cases the typed surface does
 * not cover (yet) — it accepts any `AnyMongoCommand` (typed CRUD or a
 * `RawMongoCommand` of `Document`s) and packages it into a `MongoQueryPlan`
 * with `lane: 'mongo-query'`. Row type is `unknown` because the runtime
 * cannot know what the caller's command yields.
 */
export interface QueryRoot<
  TContract extends MongoContractWithTypeMaps<MongoContract, AnyMongoTypeMaps>,
> {
  /**
   * Starts a query on a collection, by its name in the database, with the fields of the root model stored in it.
   *
   * A collection that stores several root models is refused, because nothing in its documents tells them apart. Use the ORM, where each of the models reaches the documents of all of them, or build the command with `db.raw` or `rawCommand`.
   */
  from<K extends CollectionName<TContract>>(
    collection: K & StoresOneRootModel<TContract, K>,
  ): CollectionHandle<TContract, ModelOf<TContract, K>>;
  rawCommand<C extends AnyMongoCommand>(command: C): MongoQueryPlan<unknown, C>;
}

/** Builds queries for the contract of `context`, which `mongoStatic({ contract })` and `mongo({ contract })` create after validating the contract. */
export function mongoQuery<
  TContract extends MongoContractWithTypeMaps<MongoContract, AnyMongoTypeMaps>,
>(options: { readonly context: MongoExecutionContext<TContract> }): QueryRoot<TContract> {
  const { contract } = options.context;
  return {
    from: blindCast<
      QueryRoot<TContract>['from'],
      'the checker cannot compare parameter types that depend on their own type parameter; createCollectionHandle refuses what the type refuses'
    >((collection: string) => createCollectionHandle(contract, collection)),
    rawCommand<C extends AnyMongoCommand>(command: C): MongoQueryPlan<unknown, C> {
      const c = asMongoContract(contract);
      const storageHash = c.storage?.storageHash;
      if (!storageHash) {
        throw contractError(
          'CONTRACT.VALIDATION_FAILED',
          'Contract is missing storage.storageHash. Pass a validated contract to mongoQuery().',
        );
      }
      const meta: PlanMeta = {
        target: 'mongo',
        storageHash: String(storageHash),
        lane: 'mongo-query',
      };
      return { collection: command.collection, command, meta };
    },
  };
}
