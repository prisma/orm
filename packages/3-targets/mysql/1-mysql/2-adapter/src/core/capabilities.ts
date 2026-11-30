import type {
  ConnectionCapabilities,
  DatabaseCapabilities,
} from '@internal/sql-contract/capability-providers';

/** What a MySQL 8.4 server does that the SQL family asks about (`db`), and what a connection the MySQL driver opens provides (`conn`). `RETURNING`, `LATERAL` and conflict targets are not among the server's: `ON DUPLICATE KEY UPDATE` fires on any unique key. */
export const mysqlAdapterCapabilities = Object.freeze({
  db: {
    orderBy: true,
    limit: true,
    foreignKeys: true,
    enums: true,
    defaultInInsert: true,
    jsonAgg: true,
    outerReferencesInDerivedTables: true,
    jsonAggWithoutTruncation: true,
  },
  conn: {
    interactiveTransactions: true,
  },
} as const satisfies DatabaseCapabilities & ConnectionCapabilities);
