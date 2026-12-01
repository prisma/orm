import type { DatabaseCapabilities } from '@internal/sql-contract/capability-providers';
import type { PostgresVersion } from './server-version-range';

/** For each PostgreSQL version, the database capabilities that version provides. */
export type CapabilitiesByVersion = Readonly<Record<number, DatabaseCapabilities>>;

const postgres15Capabilities = Object.freeze([
  'db.checkConstraint',
  'db.defaultInInsert',
  'db.distinctOn',
  'db.forKeyShare',
  'db.forNoKeyUpdate',
  'db.forShare',
  'db.forUpdate',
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
  'db.scalarList',
] as const satisfies DatabaseCapabilities);

/** The capabilities each supported PostgreSQL version provides. */
export const postgresCapabilitiesByVersion = {
  15: postgres15Capabilities,
  16: postgres15Capabilities,
  17: postgres15Capabilities,
  18: postgres15Capabilities,
} as const satisfies Record<PostgresVersion, CapabilitiesByVersion[number]>;
