import { ContractValidationError } from '@internal/contract/contract-validation-error';
import {
  formatVersionContent,
  type SqlContractFormatVersion,
  type SqlContractJson,
} from './format-version-content';

/** The oldest format version that can hold `contract`, which is the one a file of it is written in. */
export function sqlContractFormatVersion(contract: SqlContractJson): SqlContractFormatVersion {
  return formatVersionContent.reduce<SqlContractFormatVersion>(
    (needed, { version, nameIn }) =>
      version > needed && nameIn(contract) !== undefined ? version : needed,
    1,
  );
}

/** Refuses a contract file whose `formatVersion` is lower than the version its content needs. */
export function assertFormatVersionHolds(
  file: SqlContractJson & { readonly formatVersion: number },
): void {
  const { formatVersion } = file;
  const needed = sqlContractFormatVersion(file);
  if (formatVersion >= needed) return;
  const content = formatVersionContent.flatMap(({ version, nameIn }) =>
    version > formatVersion ? (nameIn(file) ?? []) : [],
  );
  throw new ContractValidationError(
    `The contract is in format version ${formatVersion} but has content that needs format version ${needed}: ${content.join(', ')}. Prisma does not write such a file. For contract.json, run \`prisma contract emit\` to write it again. For a contract inside an extension's package, upgrade the extension. Restore any other contract file from version control.`,
    'structural',
  );
}
