import { SQLITE_NEWEST_VERSION } from '@internal/target-sqlite/server-version-range';

/** The name this package exports the driver's list under, which the warning of a contract that requires no connection capability tells the author to include. */
export const driverCapabilityList = 'sqliteDriver';

/** The lists a SQLite contract requires as `init` writes it, and as the refusal of a missing list shows it, by the names this package exports them under: the newest SQLite version's and the driver's. */
export const requiredCapabilityLists: readonly string[] = [
  `sqlite${SQLITE_NEWEST_VERSION.replace('.', '_')}`,
  driverCapabilityList,
];
