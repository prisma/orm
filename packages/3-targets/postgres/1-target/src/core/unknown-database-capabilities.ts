import { ContractValidationError } from '@internal/contract/contract-validation-error';
import { capabilityKeysText } from '@internal/sql-contract/capability-messages';
import { DATABASE } from '@internal/sql-contract/capability-providers';
import { ownEntry } from './own-entry';
import type { CapabilitiesByVersion } from './server-version';

function unknownDatabaseCapabilitiesMessage(keys: readonly string[]): string {
  const [capabilities, them] =
    keys.length === 1 ? ['a database capability', 'it'] : ['database capabilities', 'them'];
  return `This contract requires ${capabilities} this release of Prisma does not know: ${capabilityKeysText(keys)}. Upgrade Prisma, or, if you wrote ${them}, remove ${them} from the contract's required capabilities.`;
}

/** Refuses a database capability `requiredCapabilities` turns on that no version of `table` provides: a newer release's capability, or a mistyped one, which signing could not check. */
export function assertDatabaseCapabilitiesKnown(
  requiredCapabilities: Readonly<Record<string, Readonly<Record<string, boolean>>>>,
  table: CapabilitiesByVersion,
): void {
  const rows = Object.values(table);
  const unknown = Object.entries(requiredCapabilities[DATABASE] ?? {})
    .filter(
      ([flag, required]) => required && !rows.some((row) => ownEntry(row[DATABASE], flag) === true),
    )
    .map(([flag]) => `${DATABASE}.${flag}`);
  if (unknown.length === 0) return;
  throw new ContractValidationError(unknownDatabaseCapabilitiesMessage(unknown), 'structural', {
    capabilities: unknown,
  });
}
