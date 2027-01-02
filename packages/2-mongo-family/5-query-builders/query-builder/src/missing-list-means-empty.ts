import { governingControlPolicy } from '@internal/contract/types';
import type { MongoContract } from '@internal/mongo-contract';

/**
 * Whether a required list that is missing or `null` in a document of `collection` reads as an empty list. This holds only for a collection of a contract read from a Prisma 6 schema, because Prisma 6 did not store unset lists. The contract does not record that origin, so it is inferred: the collection is managed and has no validator. An option that leaves the validators out of another contract would turn this on by accident, so it has to be told apart here. A time series is left out, because Prisma 6 has none, so its contract comes from elsewhere. When several namespaces hold the collection, this must be true of each of its entries. ADR 356.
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
