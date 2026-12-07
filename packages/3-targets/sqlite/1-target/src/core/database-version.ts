import type { SqlControlDriverInstance } from '@internal/sql-contract/types';

/** The statement that reports the version of the SQLite library in the process that opens the database. */
export const SQLITE_VERSION_QUERY = 'SELECT sqlite_version()';

/** The version text the SQLite library in the process that opens the database reports, such as `3.53.4`, or `undefined` when it reports none. */
export async function readSqliteVersionText(
  driver: Pick<SqlControlDriverInstance<string>, 'query'>,
): Promise<string | undefined> {
  const result = await driver.query<{ readonly version: unknown }>(
    `${SQLITE_VERSION_QUERY} AS version`,
    [],
  );
  const version = result.rows[0]?.version;
  return typeof version === 'string' && version.length > 0 ? version : undefined;
}
