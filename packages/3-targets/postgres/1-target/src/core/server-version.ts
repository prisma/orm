import type { DatabaseCapabilities } from '@internal/sql-contract/capability-providers';
import type { PostgresVersion } from './server-version-range';

/** For each PostgreSQL version, the database capabilities that version provides. */
export type CapabilitiesByVersion = Readonly<Record<number, DatabaseCapabilities>>;

const postgres15Capabilities = {
  db: {
    distinctOn: true,
    forNoKeyUpdate: true,
    forKeyShare: true,
    returning: true,
    defaultInInsert: true,
    lateral: true,
    scalarList: true,
    checkConstraint: true,
    insertOnConflictSkip: true,
    insertOnConflictWithoutTarget: true,
    insertOnConflictTarget: true,
    forUpdate: true,
    forShare: true,
    lockOf: true,
    lockNowait: true,
    lockSkipLocked: true,
    jsonAgg: true,
    outerReferencesInDerivedTables: true,
    jsonAggWithoutTruncation: true,
  },
} as const satisfies DatabaseCapabilities;

/** The capabilities each supported PostgreSQL version provides. */
export const postgresCapabilitiesByVersion = {
  15: postgres15Capabilities,
  16: postgres15Capabilities,
  17: postgres15Capabilities,
  18: postgres15Capabilities,
} as const satisfies Record<PostgresVersion, CapabilitiesByVersion[number]>;
