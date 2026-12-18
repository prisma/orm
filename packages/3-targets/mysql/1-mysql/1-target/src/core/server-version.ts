import type { DatabaseCapabilities } from '@internal/sql-contract/capability-providers';
import type { MysqlVersion } from './server-version-range';

const mysqlOldestVersionCapabilities = Object.freeze([
  'db.defaultInInsert',
  'db.jsonAgg',
  'db.jsonAggWithoutTruncation',
  'db.outerReferencesInDerivedTables',
  'db.rightJoin',
] as const satisfies DatabaseCapabilities);

/** The capabilities each supported MySQL version provides. `db.jsonAggWithoutTruncation` holds because Prisma's renderer sets `group_concat_max_len` for each statement that aggregates JSON. */
export const mysqlCapabilitiesByVersion = {
  '8.4': mysqlOldestVersionCapabilities,
} as const satisfies Record<MysqlVersion, DatabaseCapabilities>;
