import { MYSQL_NEWEST_VERSION } from '@internal/target-mysql/server-version-range';

/** The lists a MySQL contract requires as `init` writes it, and as the refusal of a missing list shows it, by the names this package exports them under: the newest MySQL version's and the driver's. */
export const requiredCapabilityLists: readonly string[] = [
  `mysql${MYSQL_NEWEST_VERSION.replace('.', '_')}`,
  'mysqlDriver',
];
