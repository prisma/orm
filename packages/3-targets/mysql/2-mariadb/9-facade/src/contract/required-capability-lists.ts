import { MARIADB_NEWEST_VERSION } from '@internal/target-mariadb/server-version-range';

/** The lists a MariaDB contract requires as the refusal of a missing list shows it, by the names this package exports them under: the newest MariaDB version's and the driver's. */
export const requiredCapabilityLists: readonly string[] = [
  `mariadb${MARIADB_NEWEST_VERSION.replace('.', '_')}`,
  'mariadbDriver',
];
