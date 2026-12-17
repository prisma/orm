import { SQLITE_NEWEST_VERSION } from '@internal/target-sqlite/server-version-range';

/** The names this package exports the newest SQLite version's list and the driver's list under. The warning of a contract that requires no connection capability tells the author to include the driver's. */
export const capabilityLists = {
  newestVersion: `sqlite${SQLITE_NEWEST_VERSION.replace('.', '_')}`,
  driver: 'sqliteDriver',
};

/** The lists a SQLite contract requires as `init` writes it, and as the refusal of a missing list shows it. */
export const requiredCapabilityLists: readonly string[] = [
  capabilityLists.newestVersion,
  capabilityLists.driver,
];
