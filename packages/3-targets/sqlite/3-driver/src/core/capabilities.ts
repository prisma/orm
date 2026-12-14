import type { ConnectionCapabilities } from '@internal/sql-contract/capability-providers';

/** What a connection the SQLite driver opens provides: its one connection runs `BEGIN` and savepoints for a transaction whose statements the application sends one at a time. */
export const sqliteDriverCapabilities = Object.freeze([
  'conn.interactiveTransactions',
] as const satisfies ConnectionCapabilities);
