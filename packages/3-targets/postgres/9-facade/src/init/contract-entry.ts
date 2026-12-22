import type { ContractEntryInput, ContractEntryNode } from '@internal/cli/init-contribution';
import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase } from '@internal/utils/types';
import { ContractPathEntry, Prisma7SchemaContractEntry } from '../config/contract-entry-nodes';

/** The config's `contract:` entry for `input`: a kept Prisma 7 schema lists its required capabilities here, and a new contract in its own source. */
export function contractEntry(input: ContractEntryInput): ContractEntryNode {
  if (input.kind === 'prisma7-schema') {
    return new Prisma7SchemaContractEntry(input.path);
  }
  if (input.kind !== 'starter') {
    const later: FutureCase = input.kind;
    throw new InvariantError(`init asked for a contract entry of the kind "${later}".`);
  }
  return new ContractPathEntry(input.path);
}
