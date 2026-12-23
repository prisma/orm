import type { DatabaseCapabilities } from '@internal/sql-contract/capability-providers';
import type { PostgresVersion } from './server-version-range';

const postgres15Capabilities = Object.freeze([
  'db.checkConstraint',
  'db.defaultInInsert',
  'db.distinctOn',
  'db.forKeyShare',
  'db.forNoKeyUpdate',
  'db.forShare',
  'db.forUpdate',
  'db.fullJoin',
  'db.indexNullsOrder',
  'db.insertOnConflictSkip',
  'db.insertOnConflictTarget',
  'db.insertOnConflictWithoutTarget',
  'db.jsonAgg',
  'db.jsonAggWithoutTruncation',
  'db.lateral',
  'db.lockNowait',
  'db.lockOf',
  'db.lockSkipLocked',
  'db.outerReferencesInDerivedTables',
  'db.returning',
  'db.rightJoin',
  'db.scalarList',
] as const satisfies DatabaseCapabilities);

/** The capabilities each supported PostgreSQL version provides. */
export const postgresCapabilitiesByVersion = {
  15: postgres15Capabilities,
  16: postgres15Capabilities,
  17: postgres15Capabilities,
  18: postgres15Capabilities,
} as const satisfies Record<PostgresVersion, DatabaseCapabilities>;
