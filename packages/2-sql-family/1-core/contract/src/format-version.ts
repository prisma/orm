import { ContractValidationError } from '@internal/contract/contract-validation-error';
import { blindCast } from '@internal/utils/casts';
import {
  formatVersionContent,
  type SqlContractFormatVersion,
  type SqlContractJson,
} from './format-version-content';
import { normalizeSqlDomain, normalizeSqlStorage } from './normal-form';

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
  if (formatVersion >= sqlContractFormatVersion(file)) return;
  // A file may write out a default that means the same as leaving it out. Normalizing costs almost as much as validating, so only a file with a finding pays for it.
  const contract: SqlContractJson = {
    storage: blindCast<
      SqlContractJson['storage'],
      'the normal form only leaves fields out and orders lists'
    >(normalizeSqlStorage(file.storage)),
    domain: blindCast<SqlContractJson['domain'], 'the normal form only leaves fields out'>(
      normalizeSqlDomain(file.domain),
    ),
  };
  const needed = sqlContractFormatVersion(contract);
  if (formatVersion >= needed) return;
  const content = formatVersionContent.flatMap(({ version, nameIn }) =>
    version > formatVersion ? (nameIn(contract) ?? []) : [],
  );
  throw new ContractValidationError(
    `The contract is in format version ${formatVersion} but has content that needs format version ${needed}: ${content.join(', ')}. Prisma does not write such a file. For contract.json, run \`prisma contract emit\` to write it again. For a contract inside an extension's package, upgrade the extension. Restore any other contract file from version control.`,
    'structural',
  );
}
