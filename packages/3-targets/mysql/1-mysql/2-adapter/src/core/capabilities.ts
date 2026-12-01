import type {
  ConnectionCapabilityKey,
  DatabaseCapabilityKey,
} from '@internal/sql-contract/capability-providers';

/** What a MySQL 8.4 server does that the SQL family asks about (`db.`), and what a connection the MySQL driver opens provides (`conn.`). `RETURNING`, `LATERAL` and conflict targets are not among the server's: `ON DUPLICATE KEY UPDATE` fires on any unique key. */
export const mysqlAdapterCapabilities = Object.freeze([
  'conn.interactiveTransactions',
  'db.defaultInInsert',
  'db.enums',
  'db.foreignKeys',
  'db.jsonAgg',
  'db.jsonAggWithoutTruncation',
  'db.limit',
  'db.orderBy',
  'db.outerReferencesInDerivedTables',
] as const satisfies readonly (DatabaseCapabilityKey | ConnectionCapabilityKey)[]);
