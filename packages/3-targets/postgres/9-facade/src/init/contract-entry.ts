import type { ContractEntryInput, ContractEntryNode } from '@internal/cli/init-contribution';
import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase } from '@internal/utils/types';
import {
  Prisma7SchemaContractEntry,
  PrismaSchemaContractEntry,
  TypeScriptContractEntry,
} from '../config/contract-entry-nodes';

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
    : new PrismaSchemaContractEntry(input.path);
}
