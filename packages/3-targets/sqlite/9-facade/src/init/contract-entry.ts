import type { ContractEntryInput, ContractEntryNode } from '@internal/cli/init-contribution';
import {
  PrismaSchemaContractEntry,
  TypeScriptContractEntry,
} from '@internal/family-sql/contract-entry-nodes';
import { InvariantError } from '@internal/utils/invariant-error';
import { requiredCapabilityLists } from '../contract/required-capability-lists';
import { configModule } from './templates';

/** The config's `contract:` entry for `input`. SQLite has no Prisma 7 schema entry. */
export function contractEntry(input: ContractEntryInput): ContractEntryNode {
  if (input.kind !== 'starter') {
    throw new InvariantError(`init asked SQLite for a contract entry of the kind "${input.kind}".`);
  }
  return input.mode === 'typescript'
    ? new TypeScriptContractEntry(input.path)
    : new PrismaSchemaContractEntry(input.path, configModule, requiredCapabilityLists);
}
