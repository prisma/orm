import { domainModelsAtDefaultNamespace } from '@internal/contract/types';
import { collectionRootModelsOf, type MongoContract } from '@internal/mongo-contract';
import { ormError } from './orm-errors';

const waysAroundASharedCollection = {
  'from()':
    'Through the ORM, each of these models reaches the documents of all of them. Or build the command with db.raw. Where there is only mongoQuery(...), as in a migration, use rawCommand(...).',
  'lookup() from()':
    'Add the $lookup stage with .pipe(stage), or use the ORM, where each of these models reaches the documents of all of them.',
} as const;

const rootModelsByContract = new WeakMap<object, Record<string, readonly string[]>>();

/** Worked out once for each contract, because applications build plans per request. */
function rootModelsOf(contract: MongoContract): Record<string, readonly string[]> {
  const known = rootModelsByContract.get(contract);
  if (known !== undefined) return known;
  const rootModels = collectionRootModelsOf(domainModelsAtDefaultNamespace(contract.domain));
  rootModelsByContract.set(contract, rootModels);
  return rootModels;
}

/** The name of the one root model stored in `collection`. Throws for a collection the contract does not have, and for one that stores several root models. */
export function rootModelStoredIn(
  contract: MongoContract,
  collection: string,
  call: keyof typeof waysAroundASharedCollection,
): string {
  const rootModels = rootModelsOf(contract);
  const [name, ...others] = Object.hasOwn(rootModels, collection)
    ? (rootModels[collection] ?? [])
    : [];
  if (name === undefined) {
    const models = domainModelsAtDefaultNamespace(contract.domain);
    const ownCollection = Object.hasOwn(models, collection)
      ? models[collection]?.storage['collection']
      : undefined;
    const hint =
      typeof ownCollection === 'string'
        ? ` The model "${collection}" is stored in the collection "${ownCollection}".`
        : '';
    throw ormError(
      'ORM.COLLECTION_UNKNOWN',
      `${call}: the contract stores no model in a collection "${collection}". It takes a collection's name in the database, not a model's.${hint} Collections: ${Object.keys(rootModels).join(', ')}`,
      { meta: { collection } },
    );
  }
  if (others.length > 0) {
    const names = [name, ...others];
    throw ormError(
      'ORM.OPERATION_UNSUPPORTED',
      `${call}: the collection "${collection}" stores several root models: ${names.join(', ')}. Nothing in its documents tells them apart, so they have no one set of fields. ${waysAroundASharedCollection[call]}`,
      { meta: { collection, models: names } },
    );
  }
  return name;
}
