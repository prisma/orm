import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { postgresError } from '../errors';

/**
 * Refuses a contract with a view wherever PostgreSQL compares a database with it or signs one. The comparison doesn't look at views yet, so a database would pass and be signed although its view is missing or different.
 */
export function refuseContractWithView(contract: Contract<SqlStorage>): void {
  for (const [namespaceId, { entries }] of Object.entries(contract.storage.namespaces)) {
    const [view] = Object.keys(entries.view ?? {});
    if (view === undefined) continue;
    throw postgresError(
      'CONTRACT.ARGUMENT_INVALID',
      `This release of Prisma cannot check a view in a PostgreSQL database yet: the contract declares view "${namespaceId}.${view}". No database can be verified, changed or signed with this contract.`,
      {
        fix: 'Remove the view from the contract, or use a release of Prisma that checks views on PostgreSQL.',
        meta: { view, namespaceId },
      },
    );
  }
}
