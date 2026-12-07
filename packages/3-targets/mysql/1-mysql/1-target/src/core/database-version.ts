import type { SqlControlDriverInstance } from '@internal/sql-contract/types';

/** The statement that reports the version of the MySQL or MariaDB server. */
export const MYSQL_VERSION_QUERY = 'SELECT VERSION()';

/** The version text the MySQL or MariaDB server reports, such as `8.4.3-log`, or `undefined` when it reports none. */
export async function readMysqlVersionText(
  driver: Pick<SqlControlDriverInstance<string>, 'query'>,
): Promise<string | undefined> {
  const result = await driver.query<{ readonly version: unknown }>(
    `${MYSQL_VERSION_QUERY} AS version`,
    [],
  );
  const version = result.rows[0]?.version;
  return typeof version === 'string' && version.length > 0 ? version : undefined;
}
