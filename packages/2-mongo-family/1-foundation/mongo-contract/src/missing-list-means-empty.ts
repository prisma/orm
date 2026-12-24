import { type ControlPolicy, governingControlPolicy } from '@internal/contract/types';

interface CollectionFacts {
  readonly validator?: unknown;
  readonly options?: { readonly timeseries?: unknown };
  readonly control?: ControlPolicy;
}

interface ContractCollections {
  readonly storage: {
    readonly namespaces: Readonly<
      Record<
        string,
        {
          readonly entries: { readonly collection?: Readonly<Record<string, CollectionFacts>> };
        }
      >
    >;
  };
  readonly defaultControlPolicy?: ControlPolicy | undefined;
}

/**
 * Whether a document of `collection` that lacks a required list, or holds `null` for it, means an empty one. True only for a collection Prisma 6 laid out, which left an unset list out of the document: a managed one, for which the contract holds no validator, and which is not a time series, the one kind of managed collection that can lack a validator for another reason. MongoDB has one collection of a name, so when several namespaces hold it, all their entries must say so. ADR 356.
 */
export function missingListMeansEmpty(contract: ContractCollections, collection: string): boolean {
  const entriesOfCollection = Object.values(contract.storage.namespaces).flatMap(({ entries }) => {
    const collections = entries.collection ?? {};
    const facts = Object.hasOwn(collections, collection) ? collections[collection] : undefined;
    return facts === undefined ? [] : [facts];
  });
  return (
    entriesOfCollection.length > 0 &&
    entriesOfCollection.every(
      (facts) =>
        facts.validator === undefined &&
        facts.options?.timeseries === undefined &&
        governingControlPolicy(
          { explicitNodeControlPolicy: facts.control },
          contract.defaultControlPolicy,
        ) === 'managed',
    )
  );
}
