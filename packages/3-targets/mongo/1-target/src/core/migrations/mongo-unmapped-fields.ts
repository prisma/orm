import type { ContractWithDomain } from '@internal/contract/types';
import {
  type MongoContract,
  type MongoModelReference,
  unmappedStoredNamesOf,
} from '@internal/mongo-contract';
import { blindCast } from '@internal/utils/casts';

/** The stored names a model's documents hold and none of its fields maps, in any of `contracts`. */
export function unmappedNamesIn(
  ...contracts: readonly ContractWithDomain[]
): (model: MongoModelReference) => ReadonlySet<string> {
  return (model) =>
    new Set(
      contracts.flatMap((contract) => [
        ...unmappedStoredNamesOf(
          blindCast<MongoContract, 'the MongoDB planner is only given MongoDB contracts'>(contract),
          model,
        ),
      ]),
    );
}
