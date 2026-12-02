import type { ContractEntryInput, ContractEntryNode } from '@internal/cli/init-contribution';
import {
  PrismaSchemaContractEntry,
  TypeScriptContractEntry,
} from '@internal/family-sql/contract-entry-nodes';
import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase } from '@internal/utils/types';
import { Prisma7SchemaContractEntry } from '../config/contract-entry-nodes';
import { configModule } from '../config/module-base';
import { defaultRequiredCapabilityLists } from '../contract/default-required-capability-lists';

/** The config's `contract:` entry for `input`. */
export function contractEntry(input: ContractEntryInput): ContractEntryNode {
  if (input.kind === 'prisma7-schema') {
    return new Prisma7SchemaContractEntry(input.path);
  }
  if (input.kind !== 'starter') {
    const later: FutureCase = input.kind;
    throw new InvariantError(`init asked for a contract entry of the kind "${later}".`);
  }
  return input.mode === 'typescript'
    ? new TypeScriptContractEntry(input.path)
    : new PrismaSchemaContractEntry(input.path, configModule, defaultRequiredCapabilityLists);
}
