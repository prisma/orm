import { MYSQL_NEWEST_VERSION } from '@internal/target-mysql/server-version-range';

/** The names a target's config and contract-builder modules export its capability lists under. */
export interface CapabilityListNames {
  /** The newest version's list, such as `'mysql8_4'`. */
  readonly newestVersion: string;
  /** The driver's list, such as `'mysqlDriver'`, which the warning of a contract that requires no connection capability tells the author to include. */
  readonly driver: string;
}

/** The names this package exports the newest MySQL version's list and the driver's list under. */
export const capabilityLists: CapabilityListNames = {
  newestVersion: `mysql${MYSQL_NEWEST_VERSION.replace('.', '_')}`,
  driver: 'mysqlDriver',
};

/** The lists a MySQL contract requires as `init` writes it, and as the refusal of a missing list shows it. */
export const requiredCapabilityLists: readonly string[] = [
  capabilityLists.newestVersion,
  capabilityLists.driver,
];
