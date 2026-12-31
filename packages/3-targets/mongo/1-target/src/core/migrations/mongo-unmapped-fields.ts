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
import { InvariantError } from '@internal/utils/invariant-error';
import { type OpFactoryCall, RenameFieldCall, UnsetFieldCall } from './op-factory-call';

/**
 * The stored names that the documents of `collection` hold and no field maps, such as those of `@ignore` fields: what the collection's one document shape lists beyond its root model, and an `_id` that the model does not declare. Empty where several root models share the collection, because the contract builder lets none of them have such a field, and in a contract that lists no documents.
 */
export function unmappedNamesIn(
  contract: ContractWithDomain,
  collection: string,
): ReadonlySet<string> {
  return new Set(
    Object.keys(contract.domain.namespaces).flatMap((namespaceId) => {
      const models = mongoModelsOf(contract.domain, namespaceId);
      const [root, ...otherRoots] = collectionRootModelsOf(models)[collection] ?? [];
      const model = root === undefined || otherRoots.length > 0 ? undefined : models[root];
      if (model === undefined) return [];
      const collections = blindCast<
        Readonly<Record<string, MongoCollection>> | undefined,
        'the collection entries of a MongoDB contract are MongoCollection'
      >(contract.storage.namespaces[namespaceId]?.entries['collection']);
      const [shape] = collections?.[collection]?.documentShapes ?? [];
      const mapped = new Set([
        ...Object.values(ownStoredNamesOf(model)),
        ...Object.values(ownEmbedStoredNamesOf(model)),
      ]);
      return Object.keys(shape?.fields ?? {}).filter((name) => !mapped.has(name));
    }),
  );
}

/** The unmapped names in the documents of a root model; none for a variant or an embedded model. */
export function unmappedNamesOf(
  contract: ContractWithDomain,
  reference: MongoModelReference,
): ReadonlySet<string> {
  const models = mongoModelsOf(contract.domain, reference.namespaceId);
  const collection = Object.hasOwn(models, reference.model)
    ? models[reference.model]?.storage.collection
    : undefined;
  return collection !== undefined &&
    collectionRootModelsOf(models)[collection]?.[0] === reference.model
    ? unmappedNamesIn(contract, collection)
    : new Set();
}

/** Throws if a finished plan takes the values of a field away from documents that `contract` lists as holding them. The planning of each step must leave such a step out or refuse it, so no user sees this error. */
export function assertKeepsUnmappedValues(
  contract: ContractWithDomain,
  calls: readonly OpFactoryCall[],
): void {
  for (const call of calls) {
    if (!(call instanceof UnsetFieldCall || call instanceof RenameFieldCall)) continue;
    const taken = call instanceof UnsetFieldCall ? call.field : call.from;
    if (unmappedNamesIn(contract, call.collection).has(taken)) {
      throw new InvariantError(
        `"${call.label}" would take away values that the new contract lists as unmapped`,
      );
    }
  }
}
