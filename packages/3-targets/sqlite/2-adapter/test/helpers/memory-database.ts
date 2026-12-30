import { DatabaseSync } from 'node:sqlite';
import type { SqlQueryable } from '@internal/sql-relational-core/ast';

type SqliteParam = string | number | null;

/** An in-memory SQLite database, reachable as a runtime queryable and as a driver, that records each statement sent to it. */
export function memoryDatabase() {
  const db = new DatabaseSync(':memory:');
  const statements: string[] = [];

  function rowsFor(sql: string, params: readonly unknown[]): unknown[] {
    statements.push(sql);
    return db.prepare(sql).all(...(params as SqliteParam[]));
  }

  const queryable: SqlQueryable = {
    execute: async () => ({ affectedRows: 0 }),
    async *query<Row>(request: { sql: string; params?: readonly unknown[] }) {
      yield* rowsFor(request.sql, request.params ?? []) as Row[];
    },
  };

  const driver = {
    async query<Row = Record<string, unknown>>(sql: string, params?: readonly unknown[]) {
      return { rows: rowsFor(sql, params ?? []) as Row[] };
    },
  };

  return { db, queryable, driver, statements, close: () => db.close() };
}
