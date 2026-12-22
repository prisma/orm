import type { ContractConfig } from '@internal/config/config-types';
import type { RequiredCapabilities } from '@internal/sql-contract/capability-providers';
import {
  type RequiredCapabilitiesFix,
  requiredCapabilitiesFor,
} from '@internal/sql-contract/required-capabilities';
import { prisma7Contract } from '@internal/sql-contract-prisma7/provider';
import { prisma7PostgresBinding } from '@internal/target-postgres/prisma7-binding';
import { renderImports } from '@internal/ts-render';
import { Prisma7SchemaContractEntry } from './contract-entry-nodes';

/** What a Prisma 7 schema contract requires of its database and its connection. */
export interface Prisma7SchemaOptions {
  /** Everything the contract requires, each capability as its key: `[...postgres18, ...postgresDriver]`. The list must not be empty. */
  readonly requiredCapabilities: RequiredCapabilities;
}

/** The whole contract entry, as `init` writes it, since a call with no options has no place for the line alone. The config already imports `prisma7Schema`. */
function wholeEntry(schemaPath: string): RequiredCapabilitiesFix {
  const entry = new Prisma7SchemaContractEntry(schemaPath);
  return {
    line: `contract: ${entry.renderTypeScript()}`,
    imports: renderImports(
      entry.importRequirements().filter(({ symbol }) => symbol !== 'prisma7Schema'),
    ).trim(),
    writeIn: 'as the contract entry in the config',
  };
}

/**
 * Reads a Prisma 7 `schema.prisma` (or a directory of `.prisma` files) as the
 * contract source, so Prisma 8 can adopt a database Prisma 7 still migrates.
 */
export function prisma7Schema(schemaPath: string, options: Prisma7SchemaOptions): ContractConfig {
  const requiredCapabilities = requiredCapabilitiesFor(
    options?.requiredCapabilities,
    `in the options of prisma7Schema('${schemaPath}')`,
    wholeEntry(schemaPath),
  );
  return prisma7Contract(schemaPath, { binding: prisma7PostgresBinding, requiredCapabilities });
}
