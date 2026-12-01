import type {
  ConnectionCapabilityKey,
  DatabaseCapabilityKey,
} from '@internal/sql-contract/capability-providers';

export const sqliteAdapterCapabilities = Object.freeze([
  'conn.interactiveTransactions',
  'db.foreignKeys',
  'db.insertOnConflictSkip',
  'db.insertOnConflictTarget',
  'db.insertOnConflictWithoutTarget',
  'db.jsonAgg',
  'db.jsonAggWithoutTruncation',
  'db.limit',
  'db.orderBy',
  'db.outerReferencesInDerivedTables',
  'db.returning',
] as const satisfies readonly (DatabaseCapabilityKey | ConnectionCapabilityKey)[]);
