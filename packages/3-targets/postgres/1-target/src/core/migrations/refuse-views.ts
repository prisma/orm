import { blindCast } from '@internal/utils/casts';
import { postgresError } from '../errors';

interface NamespacesWithEntries {
  readonly storage?: {
    readonly namespaces?: Readonly<
      Record<string, { readonly entries?: { readonly view?: Readonly<Record<string, unknown>> } }>
    >;
  };
}

/**
 * Refuses a contract with a view before PostgreSQL reads a database to compare it with the contract, and before it runs a migration that signs one. Neither looks at views yet, so a database would be signed although its view is missing or different. `contract` is a contract, the merged namespaces of several, or nothing.
 */
export function refuseContractWithView(contract: unknown): void {
  const namespaces =
    blindCast<
      NamespacesWithEntries | undefined,
      'introspection gets a contract, or an object with the merged namespaces of several, or nothing'
    >(contract)?.storage?.namespaces ?? {};
  for (const [namespaceId, { entries }] of Object.entries(namespaces)) {
    const [view] = Object.keys(entries?.view ?? {});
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
