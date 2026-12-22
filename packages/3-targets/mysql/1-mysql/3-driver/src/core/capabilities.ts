import type { ConnectionCapabilities } from '@internal/sql-contract/capability-providers';

/** What a connection the MySQL driver opens provides: a connection held for a transaction whose statements the application sends one at a time. MariaDB's driver is this driver. */
export const mysqlDriverCapabilities = Object.freeze([
  'conn.interactiveTransactions',
] as const satisfies ConnectionCapabilities);
