import { POSTGRES_NEWEST_VERSION } from '@internal/target-postgres/server-version-range';

/** The lists a PostgreSQL contract requires as `init` writes it, and as the refusal of a missing list shows it, by the names this package exports them under: the newest PostgreSQL version's and the driver's. */
export const requiredCapabilityLists = [
  `postgres${POSTGRES_NEWEST_VERSION}`,
  'postgresDriver',
] as const;
