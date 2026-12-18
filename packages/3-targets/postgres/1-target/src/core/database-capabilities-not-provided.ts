import {
  databaseCapabilitiesNotProvidedByVersion,
  databaseCapabilitiesProvidedByVersion,
} from '@internal/family-sql/control';
import type { DatabaseCapabilitiesNotProvided } from '@internal/framework-components/control';
import type { CapabilitiesByVersion } from '@internal/sql-contract/capability-providers';
import { postgresCapabilitiesByVersion } from './server-version';

const POSTGRES_VERSION_QUERY = 'SHOW server_version_num';

/** The major version of a `server_version_num`: 9 for 9.6, 15 for 15.4. */
function majorOf(serverVersionNumber: number): number {
  return Math.floor(serverVersionNumber / 10000);
}

/** The minor version of a `server_version_num`: 6 for 9.6, 4 for 15.4. */
function minorOf(serverVersionNumber: number): number {
  return serverVersionNumber >= 100000
    ? serverVersionNumber % 10000
    : Math.floor(serverVersionNumber / 100) % 100;
}

/** A `server_version_num` as PostgreSQL writes its version: `15.4`, or `9.6` before PostgreSQL 10. */
function versionText(serverVersionNumber: number): string {
  return `${majorOf(serverVersionNumber)}.${minorOf(serverVersionNumber)}`;
}

/**
 * What a PostgreSQL server at `serverVersionNumber` does not provide of the database capabilities (`db.`) a contract requires, by `table`, or `undefined` when it provides them all. A `db.` key no row of `table` provides is not provided by any version. The connection's (`conn.`) are the client's to check against its adapter and driver.
 */
export function postgresDatabaseCapabilitiesNotProvided(input: {
  readonly required: readonly string[];
  readonly table: CapabilitiesByVersion;
  readonly serverVersionNumber: number | undefined;
}): DatabaseCapabilitiesNotProvided | undefined {
  const { serverVersionNumber } = input;
  return databaseCapabilitiesNotProvidedByVersion({
    database: 'PostgreSQL',
    table: input.table,
    required: input.required,
    databaseVersion:
      serverVersionNumber === undefined
        ? undefined
        : {
            version: [majorOf(serverVersionNumber), minorOf(serverVersionNumber)],
            label: versionText(serverVersionNumber),
          },
    versionQuery: POSTGRES_VERSION_QUERY,
  });
}

/** What a PostgreSQL server at `serverVersionNumber` does not provide of `required`, by PostgreSQL's table. */
export function postgresDatabaseCapabilitiesNotProvidedByTable(
  required: readonly string[],
  serverVersionNumber: number | undefined,
): DatabaseCapabilitiesNotProvided | undefined {
  return postgresDatabaseCapabilitiesNotProvided({
    required,
    table: postgresCapabilitiesByVersion,
    serverVersionNumber,
  });
}

/** The database capabilities a PostgreSQL server at `serverVersionNumber` provides, by `table`. */
export function postgresDatabaseCapabilitiesProvided(input: {
  readonly table: CapabilitiesByVersion;
  readonly serverVersionNumber: number | undefined;
}): readonly string[] {
  const { serverVersionNumber } = input;
  return databaseCapabilitiesProvidedByVersion({
    table: input.table,
    databaseVersion:
      serverVersionNumber === undefined
        ? undefined
        : {
            version: [majorOf(serverVersionNumber), minorOf(serverVersionNumber)],
            label: versionText(serverVersionNumber),
          },
  });
}
