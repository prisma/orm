import { MYSQL_NEWEST_VERSION } from '@internal/target-mysql/server-version-range';

/** The name this package exports the driver's list under, which the warning of a contract that requires no connection capability tells the author to include. */
export const driverCapabilityList = 'mysqlDriver';

/** The lists a MySQL contract requires as `init` writes it, and as the refusal of a missing list shows it, by the names this package exports them under: the newest MySQL version's and the driver's. */
export const requiredCapabilityLists: readonly string[] = [
  `mysql${MYSQL_NEWEST_VERSION.replace('.', '_')}`,
  driverCapabilityList,
];
