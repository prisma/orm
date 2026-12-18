import type { DatabaseCapabilities } from '@internal/sql-contract/capability-providers';
import type { MariadbVersion } from './server-version-range';

const mariadbOldestVersionCapabilities = Object.freeze([
  'db.defaultInInsert',
  'db.jsonAgg',
  'db.rightJoin',
] as const satisfies DatabaseCapabilities);

/** The capabilities each supported MariaDB version provides. MariaDB does not resolve an outer reference inside a derived table, and it cuts an oversized `JSON_ARRAYAGG` with only a warning, so it provides neither `db.outerReferencesInDerivedTables` nor `db.jsonAggWithoutTruncation`. */
export const mariadbCapabilitiesByVersion = {
  '10.11': mariadbOldestVersionCapabilities,
} as const satisfies Record<MariadbVersion, DatabaseCapabilities>;
