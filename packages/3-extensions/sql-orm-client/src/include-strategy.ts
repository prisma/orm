import type { Contract } from '@internal/contract/types';
import { capabilityUnavailableMessage } from '@internal/sql-contract/capability-messages';
import { DATABASE } from '@internal/sql-contract/capability-providers';
import type { SqlStorage } from '@internal/sql-contract/types';
import { ormError } from './orm-errors';
import type { CollectionState, IncludeExpr } from './types';

export type IncludeStrategy = 'join' | 'query';

const oneQueryIncludeCapabilities = [
  'jsonAgg',
  'outerReferencesInDerivedTables',
  'jsonAggWithoutTruncation',
] as const;

function oneQueryIncludeCapabilitiesMissing(contract: Contract<SqlStorage>): readonly string[] {
  const database = contract.requiredCapabilities[DATABASE];
  return oneQueryIncludeCapabilities
    .filter((capability) => database?.[capability] !== true)
    .map((capability) => `${DATABASE}.${capability}`);
}

export function selectIncludeStrategy(contract: Contract<SqlStorage>): IncludeStrategy {
  return oneQueryIncludeCapabilitiesMissing(contract).length === 0 ? 'join' : 'query';
}

/** Whether a read leaves its includes to statements of their own, one query per relation. */
export function loadsIncludesPerRelation(
  contract: Contract<SqlStorage>,
  includes: readonly IncludeExpr[],
): boolean {
  return includes.length > 0 && selectIncludeStrategy(contract) === 'query';
}

/**
 * A prepared read is one statement, and includes that load with one query per relation take several.
 */
export function assertPreparableIncludes(
  contract: Contract<SqlStorage>,
  state: CollectionState,
  method: string,
): void {
  if (!loadsIncludesPerRelation(contract, state.includes)) {
    return;
  }
  const capabilities = oneQueryIncludeCapabilitiesMissing(contract);
  const them = capabilities.length === 1 ? 'it' : 'them';
  throw ormError(
    'ORM.CAPABILITY_MISSING',
    capabilityUnavailableMessage(
      `\`prepared.${method}()\` with includes`,
      capabilities,
      `Without ${them}, includes load with one query per relation, and a prepared read is one statement.`,
    ),
    { meta: { capabilities, method: `prepared.${method}` } },
  );
}
