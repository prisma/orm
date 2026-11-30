import type {
  ConnectionCapabilities,
  DatabaseCapabilities,
} from '@internal/sql-contract/capability-providers';

export const sqliteAdapterCapabilities = Object.freeze({
  db: {
    orderBy: true,
    limit: true,
    lateral: false,
    jsonAgg: true,
    outerReferencesInDerivedTables: true,
    jsonAggWithoutTruncation: true,
    returning: true,
    foreignKeys: true,
    enums: false,
    insertOnConflictSkip: true,
    insertOnConflictWithoutTarget: true,
    insertOnConflictTarget: true,
  },
  conn: {
    interactiveTransactions: true,
  },
} as const satisfies DatabaseCapabilities & ConnectionCapabilities);
