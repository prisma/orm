import { type PlanMeta, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import type { CollectionName, MongoContract } from '@internal/mongo-contract';
import type { MongoExecutionContext } from '@internal/mongo-query-ast/execution';
import { ormError } from './orm-errors';
import { createRawMongoCollection, type RawMongoCollection } from './raw-collection';

export interface MongoRawClient<TContract extends MongoContract> {
  /** Raw commands on one of the contract's collections, by its name in the database. */
  collection<K extends CollectionName<TContract>>(collection: K): RawMongoCollection;
}

export function mongoRaw<TContract extends MongoContract>(options: {
  readonly context: MongoExecutionContext<TContract>;
}): MongoRawClient<TContract> {
  const { contract } = options.context;
  const collections = contract.storage.namespaces[UNBOUND_NAMESPACE_ID]?.entries.collection ?? {};

  return {
    collection<K extends CollectionName<TContract>>(collection: K): RawMongoCollection {
      if (!Object.hasOwn(collections, collection)) {
        throw ormError(
          'ORM.COLLECTION_UNKNOWN',
          `raw.collection(): the contract has no collection "${collection}". It takes a collection's name in the database, not a model's. Collections: ${Object.keys(collections).join(', ')}`,
          { meta: { collection } },
        );
      }
      const meta: PlanMeta = {
        target: 'mongo',
        storageHash: contract.storage.storageHash,
        lane: 'mongo-raw',
      };

      return createRawMongoCollection(collection, meta);
    },
  };
}
