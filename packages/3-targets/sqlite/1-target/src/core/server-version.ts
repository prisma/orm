import type { DatabaseCapabilities } from '@internal/sql-contract/capability-providers';
import type { SqliteVersion } from './server-version-range';

const sqliteOldestVersionCapabilities = Object.freeze([
  'db.insertOnConflictSkip',
  'db.insertOnConflictTarget',
  'db.insertOnConflictWithoutTarget',
  'db.jsonAgg',
  'db.jsonAggWithoutTruncation',
  'db.outerReferencesInDerivedTables',
  'db.returning',
] as const satisfies DatabaseCapabilities);

/** The capabilities each supported SQLite version provides. SQLite has no server: the version is that of the SQLite library in the process that opens the database file. Prisma's own tables use the `->` operator, which SQLite added in 3.38. */
export const sqliteCapabilitiesByVersion = {
  '3.38': sqliteOldestVersionCapabilities,
} as const satisfies Record<SqliteVersion, DatabaseCapabilities>;
