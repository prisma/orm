import { governingControlPolicy } from '@internal/contract/types';
import type { MongoContract } from '@internal/mongo-contract';

/**
 * Whether a document of `collection` that lacks a required list, or holds `null` for it, means an empty one. True only for a collection that Prisma 6 laid out, which left an unset list out of the document. Such a collection is managed, has no validator in the contract, and is not a time series, the one other kind of managed collection that has none. When several namespaces hold the collection, all their entries must say so. ADR 356.
 */
export function missingListMeansEmpty(
  contract: Pick<MongoContract, 'storage' | 'defaultControlPolicy'>,
  collection: string,
): boolean {
  const entries = Object.values(contract.storage.namespaces).flatMap(({ entries }) => {
    const collections = entries.collection ?? {};
    const entry = Object.hasOwn(collections, collection) ? collections[collection] : undefined;
    return entry === undefined ? [] : [entry];
  });
  return (
    entries.length > 0 &&
    entries.every(
      ({ validator, options, control }) =>
        validator === undefined &&
        options?.timeseries === undefined &&
        governingControlPolicy(
          { explicitNodeControlPolicy: control },
          contract.defaultControlPolicy,
        ) === 'managed',
    )
  );
}
