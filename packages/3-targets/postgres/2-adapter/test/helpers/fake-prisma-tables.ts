import type { SqlQueryable } from '@internal/sql-relational-core/ast';

/** What a fake database holds of Prisma's own tables. */
export interface FakePrismaTables {
  /** Tables present, each as `schema.table`. */
  readonly tables: readonly string[];
  readonly signatureColumns?: readonly string[];
  readonly signatureRows?: readonly Record<string, unknown>[];
  /** What a read of `prisma.signatures` fails with, when it fails. */
  readonly signatureReadError?: Error;
}

export interface Statement {
  readonly sql: string;
  readonly params: readonly unknown[];
}

const ALL_SIGNATURE_COLUMNS = ['space', 'core_hash', 'profile_hash', 'invariants', 'signed_at'];

/** Answers the statements a signature read sends, as a database holding `database` would, and records each one. */
export function fakePrismaTables(database: FakePrismaTables) {
  const statements: Statement[] = [];

  function rowsFor(sql: string, params: readonly unknown[]): readonly Record<string, unknown>[] {
    statements.push({ sql, params });
    if (sql.includes('pg_catalog.pg_attribute')) {
      return (database.signatureColumns ?? ALL_SIGNATURE_COLUMNS).map((column_name) => ({
        column_name,
      }));
    }
    if (sql.includes('pg_catalog.pg_class')) {
      return database.tables.includes(`${params[0]}.${params[1]}`) ? [{ '?column?': 1 }] : [];
    }
    if (sql.includes('FROM "prisma"."signatures"')) {
      if (database.signatureReadError !== undefined) throw database.signatureReadError;
      return database.signatureRows ?? [];
    }
    throw new Error(`unexpected statement: ${sql}`);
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

  return { queryable, driver, statements };
}
