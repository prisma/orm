import type { PrismaTableName, ReleaseCandidateTableName } from './prisma-tables';
import { quoteIdentifier } from './sql-utils';

/** What reading Prisma's own tables needs of a connection: one statement at a time, its rows returned whole. */
export interface PrismaTablesQuery {
  query<Row = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<{ readonly rows: readonly Row[] }>;
}

const ER_NO_SUCH_TABLE = 1146;
const ER_TABLEACCESS_DENIED_ERROR = 1142;

/** The server's error number of a failed statement, which the MySQL driver keeps on the error it reports or on that error's cause. */
function serverErrorNumber(error: unknown): unknown {
  if (typeof error !== 'object' || error === null) return undefined;
  const own: unknown = Reflect.get(error, 'errno');
  if (own !== undefined) return own;
  const cause: unknown = Reflect.get(error, 'cause');
  return typeof cause === 'object' && cause !== null ? Reflect.get(cause, 'errno') : undefined;
}

/**
 * Whether the database has `table`, one of Prisma's tables or of the release candidates', as a base table. `information_schema` lists only the tables the role holds a privilege on, so the server is first asked to open the table: only its answer that no such table exists means the table is missing, and any other failure, such as a refusal for a role without a grant on it, is thrown.
 */
export async function prismaTableExists(
  driver: PrismaTablesQuery,
  table: PrismaTableName | ReleaseCandidateTableName,
): Promise<boolean> {
  try {
    await driver.query(`SELECT 1 FROM ${quoteIdentifier(table)} LIMIT 0`);
  } catch (error) {
    if (serverErrorNumber(error) === ER_NO_SUCH_TABLE) return false;
    throw error;
  }
  const { rows } = await driver.query(
    "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND TABLE_TYPE = 'BASE TABLE'",
    [table],
  );
  return rows.length > 0;
}

/** Whether `error` is the server refusing the role access to a table, rather than, say, a lost connection. */
export function isTableAccessRefusal(error: unknown): boolean {
  return serverErrorNumber(error) === ER_TABLEACCESS_DENIED_ERROR;
}
