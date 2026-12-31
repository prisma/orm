import type { ContractWithDomain } from '@internal/contract/types';
import {
  collectionRootModelsOf,
  type MongoCollection,
  type MongoModelReference,
  mongoModelsOf,
  ownEmbedStoredNamesOf,
  ownStoredNamesOf,
} from '@internal/mongo-contract';
import { blindCast } from '@internal/utils/casts';

/**
 * The stored names that the documents of a root model hold and none of its fields maps, such as those of `@ignore` fields: what the collection's one document shape lists beyond the model, and an `_id` that the model does not declare. Empty where several root models share the collection, because the contract builder lets none of them have such a field, and in a contract that lists no documents.
 */
export function unmappedNamesOf(
  contract: ContractWithDomain,
  reference: MongoModelReference,
): ReadonlySet<string> {
  const models = mongoModelsOf(contract.domain, reference.namespaceId);
  const model = Object.hasOwn(models, reference.model) ? models[reference.model] : undefined;
  const collection = model?.storage.collection;
  if (model === undefined || collection === undefined) return new Set();
  const [root, ...otherRoots] = collectionRootModelsOf(models)[collection] ?? [];
  if (root !== reference.model || otherRoots.length > 0) return new Set();
  const collections = blindCast<
    Readonly<Record<string, MongoCollection>> | undefined,
    'the collection entries of a MongoDB contract are MongoCollection'
  >(contract.storage.namespaces[reference.namespaceId]?.entries['collection']);
  const [shape] = collections?.[collection]?.documentShapes ?? [];
  const mapped = new Set([
    ...Object.values(ownStoredNamesOf(model)),
    ...Object.values(ownEmbedStoredNamesOf(model)),
  ]);
  return new Set(Object.keys(shape?.fields ?? {}).filter((name) => !mapped.has(name)));
}
