import { POSTGRES_NEWEST_VERSION } from '@internal/target-postgres/server-version-range';

/** The names this package exports the newest PostgreSQL version's list and the driver's list under. The warning of a contract that requires no connection capability tells the author to include the driver's. */
export const capabilityLists = {
  newestVersion: `postgres${POSTGRES_NEWEST_VERSION}`,
  driver: 'postgresDriver',
} as const;

/** The lists `init` writes into a new project: the newest PostgreSQL version's and the driver's. A contract that lists no required capabilities requires these. */
export const defaultRequiredCapabilityLists = [
  capabilityLists.newestVersion,
  capabilityLists.driver,
] as const;
