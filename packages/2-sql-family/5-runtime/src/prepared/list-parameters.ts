import type { Contract } from '@internal/contract/types';
import { capabilityUnavailableMessage } from '@internal/sql-contract/capability-messages';
import { DATABASE } from '@internal/sql-contract/capability-providers';
import type { SqlStorage } from '@internal/sql-contract/types';
import { structuredError } from '@internal/utils/structured-error';
import type { Declaration } from './types';

const SCALAR_LIST = `${DATABASE}.scalarList`;

/** Refuses a declaration with a list parameter when the contract does not require the database to have arrays. */
export function assertListParametersAvailable(
  declaration: Declaration,
  contract: Contract<SqlStorage>,
): void {
  const lists = Object.entries(declaration)
    .filter(([, spec]) => typeof spec !== 'string' && spec.many !== undefined)
    .map(([name]) => name);
  if (lists.length === 0) return;
  if (contract.requiredCapabilities[DATABASE]?.['scalarList'] === true) return;
  throw structuredError(
    'ORM.CAPABILITY_MISSING',
    capabilityUnavailableMessage(
      `A prepared statement's list parameter (${lists.map((name) => `\`${name}\``).join(', ')})`,
      [SCALAR_LIST],
      'A list parameter is bound as one array, so the database must have arrays.',
    ),
    { meta: { capability: SCALAR_LIST, parameters: lists } },
  );
}
