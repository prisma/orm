import type {
  PreparedStatementHandle,
  SqlDriver,
  SqlExecuteRequest,
  SqlQueryable,
  SqlQueryResult,
  SqlStatementStats,
} from '@internal/sql-relational-core/ast';
import { createDevDatabase } from '@repo/test-utils';
import pg from 'pg';
import { createBoundDriverFromBinding, type PostgresBinding } from '../src/postgres-driver';

function request(sql: string, params?: readonly unknown[]): SqlExecuteRequest {
  return params === undefined ? { sql } : { sql, params };
}

export async function executeSql(
  queryable: SqlQueryable,
  sql: string,
  params?: readonly unknown[],
): Promise<SqlStatementStats> {
  return queryable.execute(request(sql, params));
}

export async function queryRows<Row>(
  queryable: SqlQueryable,
  sql: string,
  params?: readonly unknown[],
): Promise<Row[]> {
  const rows: Row[] = [];
  for await (const row of queryable.query<Row>(request(sql, params))) {
    rows.push(row);
  }
  return rows;
}

/** The rows of a `queryAll()` answer as `query()` gives them. */
export function recordsOf({ columns, rows }: SqlQueryResult): Record<string, unknown>[] {
  return rows.map((row) =>
    Array.isArray(row)
      ? Object.fromEntries(columns.map((column, index) => [column, row[index]]))
      : { ...row },
  );
}

export type DriverBindingKind = 'pgClient' | 'pgPool';

/** `'whole result'` reads through `queryAll()`, and the others through `query()`. */
export type DriverReadMode = 'whole result' | 'buffered' | 'cursor' | 'named cursor';

export async function openDevDriver(
  binding: DriverBindingKind,
  mode: DriverReadMode,
): Promise<{ driver: SqlDriver<PostgresBinding>; close: () => Promise<void> }> {
  const database = await createDevDatabase();
  const driver = createBoundDriverFromBinding(
    binding === 'pgClient'
      ? {
          kind: 'pgClient',
          client: new pg.Client({ connectionString: database.connectionString }),
          ownedByDriver: true,
        }
      : {
          kind: 'pgPool',
          pool: new pg.Pool({ connectionString: database.connectionString }),
          ownedByDriver: true,
        },
    { disabled: mode === 'buffered' || mode === 'whole result' },
  );
  return {
    driver,
    close: async () => {
      await driver.close();
      await database.close();
    },
  };
}

export function preparedStatementHandle(): PreparedStatementHandle {
  let name: unknown;
  return {
    get: () => name,
    set: (value: unknown) => {
      name = value;
    },
  };
}

export async function queryRowsInMode<Row>(
  queryable: SqlQueryable,
  mode: DriverReadMode,
  sql: string,
  params?: readonly unknown[],
): Promise<Row[]> {
  if (mode === 'whole result') {
    const answer = await queryable.queryAll?.(request(sql, params));
    if (answer === undefined) throw new Error('queryAll() declined');
    return recordsOf(answer) as Row[];
  }
  const rows: Row[] = [];
  for await (const row of queryable.query<Row>({
    ...request(sql, params),
    ...(mode === 'named cursor' ? { preparedStatementHandle: preparedStatementHandle() } : {}),
  })) {
    rows.push(row);
  }
  return rows;
}
