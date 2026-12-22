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

const sqlite3_39Capabilities = Object.freeze([
  'db.fullJoin',
  'db.insertOnConflictSkip',
  'db.insertOnConflictTarget',
  'db.insertOnConflictWithoutTarget',
  'db.jsonAgg',
  'db.jsonAggWithoutTruncation',
  'db.outerReferencesInDerivedTables',
  'db.returning',
  'db.rightJoin',
] as const satisfies DatabaseCapabilities);

/** The capabilities each supported SQLite version provides. SQLite has no server: the version is that of the SQLite library in the process that opens the database file. Prisma's own tables use the `->` operator, which SQLite added in 3.38; `FULL JOIN` and `RIGHT JOIN` arrived in 3.39. */
export const sqliteCapabilitiesByVersion = {
  '3.38': sqliteOldestVersionCapabilities,
  '3.39': sqlite3_39Capabilities,
} as const satisfies Record<SqliteVersion, DatabaseCapabilities>;
