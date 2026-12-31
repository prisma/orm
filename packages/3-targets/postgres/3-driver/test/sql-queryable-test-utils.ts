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

/** The error of pg for a `query_timeout` that passed, with what the driver adds to it. */
export const timedOut = {
  name: 'Error',
  message: 'Query read timeout',
  code: 'DRIVER.QUERY_TIMEOUT',
  category: 'DRIVER',
  severity: 'error',
  why: 'The query_timeout of the pg client passed before the statement was done. That does not stop a statement on the server. Nothing of a transaction is stored before its COMMIT is sent. If the statement was the COMMIT, or ran outside a transaction, what it writes or commits may be stored or not, and neither this error nor Prisma can tell which. In these two cases, if you send the statement or run the transaction again, its work may be stored twice.',
  nextActions: [
    {
      kind: 'user-choice',
      label:
        "Set PostgreSQL's statement_timeout below query_timeout. The server then stops a slow statement itself and stores nothing of it, except what a procedure has committed before. It does not stop a slow COMMIT. Or set a longer query_timeout.",
    },
  ],
};
