import type { CapabilityListNames } from '@internal/mysql/config';
import { MARIADB_NEWEST_VERSION } from '@internal/target-mariadb/server-version-range';

/** The names this package exports the newest MariaDB version's list and the driver's list under. */
export const capabilityLists: CapabilityListNames = {
  newestVersion: `mariadb${MARIADB_NEWEST_VERSION.replace('.', '_')}`,
  driver: 'mariadbDriver',
};

/** The lists a MariaDB contract requires as the refusal of a missing list shows it. */
export const requiredCapabilityLists: readonly string[] = [
  capabilityLists.newestVersion,
  capabilityLists.driver,
];
