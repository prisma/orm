import type {
  ConnectionCapabilityKey,
  DatabaseCapabilityKey,
} from '@internal/sql-contract/capability-providers';

/** What a MariaDB 10.11 server does that the SQL family asks about, and what its connection provides: MySQL's capabilities without three. It lacks `db.returning`, as MySQL does: MariaDB has `INSERT … RETURNING` and `DELETE … RETURNING` but no `UPDATE … RETURNING`, and the capability covers every statement kind. MariaDB does not resolve an outer reference inside a derived table (`db.outerReferencesInDerivedTables`), and it cuts an oversized `JSON_ARRAYAGG` with only a warning (`db.jsonAggWithoutTruncation`). */
export const mariadbAdapterCapabilities = Object.freeze([
  'conn.interactiveTransactions',
  'db.defaultInInsert',
  'db.enums',
  'db.foreignKeys',
  'db.jsonAgg',
  'db.limit',
  'db.orderBy',
] as const satisfies readonly (DatabaseCapabilityKey | ConnectionCapabilityKey)[]);
