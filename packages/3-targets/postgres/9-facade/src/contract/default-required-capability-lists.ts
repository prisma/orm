import { POSTGRES_NEWEST_VERSION } from '@internal/target-postgres/server-version-range';

/** The lists `init` writes into a new project, by the names this package exports them under: the newest PostgreSQL version's and the driver's. */
export const newProjectCapabilityLists = [
  `postgres${POSTGRES_NEWEST_VERSION}`,
  'postgresDriver',
] as const;

/**
 * What a contract that lists no required capabilities requires until Prisma 9.0, by the same names. It stays PostgreSQL 18's list when Prisma supports a newer version: following the newest would change what such a contract requires, and so its profile hash, without its author changing anything.
 */
export const defaultRequiredCapabilityLists = ['postgres18', 'postgresDriver'] as const;
