import type { ContractConfig } from '@internal/config/config-types';
import type { RequiredCapabilities } from '@internal/sql-contract/capability-providers';
import {
  requiredCapabilitiesFix,
  requiredCapabilitiesFor,
} from '@internal/sql-contract/required-capabilities';
import { prisma7Contract } from '@internal/sql-contract-prisma7/provider';
import { prisma7PostgresBinding } from '@internal/target-postgres/prisma7-binding';
import { defaultRequiredCapabilityLists } from '../contract/default-required-capability-lists';
import { configModule } from './module-base';

/** What a Prisma 7 schema contract requires of its database and its connection. */
export interface Prisma7SchemaOptions {
  /** Everything the contract requires, each capability as its key: `[...postgres18, ...postgresDriver]`. The list must not be empty. */
  readonly requiredCapabilities: RequiredCapabilities;
}

const fix = requiredCapabilitiesFix(configModule, defaultRequiredCapabilityLists);

/**
 * Reads a Prisma 7 `schema.prisma` (or a directory of `.prisma` files) as the
 * contract source, so Prisma 8 can adopt a database Prisma 7 still migrates.
 */
export function prisma7Schema(schemaPath: string, options: Prisma7SchemaOptions): ContractConfig {
  const requiredCapabilities = requiredCapabilitiesFor(
    options?.requiredCapabilities,
    `in the options of prisma7Schema('${schemaPath}')`,
    fix,
  );
  return prisma7Contract(schemaPath, { binding: prisma7PostgresBinding, requiredCapabilities });
}
