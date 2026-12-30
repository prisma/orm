import type { Contract } from '@internal/contract/types';
import type { ContractSerializer } from '@internal/framework-components/control';
import type { JsonObject } from '@internal/utils/json';

/** Prints a contract as plain JSON with format version 1, and reads a document back as it is. */
export const stubContractSerializer: ContractSerializer<Contract> = {
  serializeContract: (contract) => ({
    formatVersion: 1,
    ...(JSON.parse(JSON.stringify(contract)) as JsonObject),
  }),
  deserializeContract: <T extends Contract = Contract>(json: unknown) => json as T,
  normalizeStorage: (storage) => storage,
};
