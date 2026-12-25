import type { ContractWithDomain } from '@internal/contract/types';
import { type MongoModelReference, mongoModelsOf } from '@internal/mongo-contract';

/** The stored names a model's documents hold and none of its fields maps, in any of `contracts`. The list of a saved contract can be out of date, since a change of `@ignore` alone does not rewrite it. So what a plan may remove is asked of the destination. */
export function unmappedNamesIn(
  ...contracts: readonly ContractWithDomain[]
): (model: MongoModelReference) => ReadonlySet<string> {
  return ({ namespaceId, model }) =>
    new Set(
      contracts.flatMap((contract) => {
        const models = mongoModelsOf(contract.domain, namespaceId);
        return Object.hasOwn(models, model) ? (models[model]?.storage.unmappedFields ?? []) : [];
      }),
    );
}
