import { ContractValidationError } from '@internal/contract/contract-validation-error';
import type { Contract } from '@internal/contract/types';
import { formatVersionContent, type SqlContractFormatVersion } from './format-version-content';
import type { SqlStorage } from './types';

/** The oldest format version that can hold `contract`, which is the one a file of it is written in. */
export function sqlContractFormatVersion(contract: Contract<SqlStorage>): SqlContractFormatVersion {
  return formatVersionContent.reduce<SqlContractFormatVersion>(
    (needed, { version, nameIn }) =>
      version > needed && nameIn(contract) !== undefined ? version : needed,
    1,
  );
}

/** Refuses a contract read from a file whose own `formatVersion` is lower than the version its content needs. */
export function assertFormatVersionHolds(
  formatVersion: unknown,
  contract: Contract<SqlStorage>,
): void {
  const needed = sqlContractFormatVersion(contract);
  if (typeof formatVersion !== 'number' || formatVersion >= needed) return;
  const content = formatVersionContent.flatMap(({ version, nameIn }) =>
    version > formatVersion ? (nameIn(contract) ?? []) : [],
  );
  throw new ContractValidationError(
    `The contract is in format version ${formatVersion} but has content that needs format version ${needed}: ${content.join(', ')}. Prisma does not write such a file. Run \`prisma contract emit\` to write contract.json again, and restore any other contract file from version control.`,
    'structural',
  );
}
