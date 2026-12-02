import {
  databaseCapabilitiesNotProvidedByVersion,
  parseDatabaseVersion,
  runnerFailure,
  type SqlMigrationRunnerExecuteOptions,
  type SqlMigrationRunnerFailure,
} from '@internal/family-sql/control';
import {
  type DatabaseCapabilitiesNotProvided,
  databaseCapabilitiesNotProvidedText,
  withDatabaseUnchanged,
  withFailingSpace,
} from '@internal/framework-components/control';
import type { CapabilitiesByVersion } from '@internal/sql-contract/capability-providers';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { notOk, okVoid, type Result } from '@internal/utils/result';
import { MYSQL_VERSION_QUERY, readMysqlVersionText } from '../database-version';
import { mysqlCapabilitiesByVersion } from '../server-version';

/** The versions of MySQL, or of a target that extends it, that a check reads a database's version against: the database's name as messages write it, and its table of versions. */
export interface MysqlDatabaseVersions {
  readonly database: string;
  readonly table: CapabilitiesByVersion;
}

/** MySQL's versions. */
export const mysqlDatabaseVersions: MysqlDatabaseVersions = {
  database: 'MySQL',
  table: mysqlCapabilitiesByVersion,
};

/** What a database whose version text is `versionText` does not provide of `required`, by `versions`, or `undefined` when it provides it all. */
export function mysqlDatabaseCapabilitiesNotProvided(input: {
  readonly versions: MysqlDatabaseVersions;
  readonly required: readonly string[];
  readonly versionText: string | undefined;
}): DatabaseCapabilitiesNotProvided | undefined {
  return databaseCapabilitiesNotProvidedByVersion({
    database: input.versions.database,
    table: input.versions.table,
    required: input.required,
    databaseVersion:
      input.versionText === undefined ? undefined : parseDatabaseVersion(input.versionText),
    versionQuery: MYSQL_VERSION_QUERY,
  });
}

/**
 * Refuses a database that does not provide a capability some space's destination contract requires of it. It reads the server's version once and checks every space before any space runs, so a refused run changes nothing.
 */
export async function ensureMysqlDatabaseProvidesCapabilities<TargetDetails>(
  driver: SqlControlDriverInstance<string>,
  perSpaceOptions: ReadonlyArray<SqlMigrationRunnerExecuteOptions<TargetDetails>>,
  versions: MysqlDatabaseVersions,
): Promise<Result<void, SqlMigrationRunnerFailure>> {
  const versionText = await readMysqlVersionText(driver);
  for (const spaceOptions of perSpaceOptions) {
    const notProvided = mysqlDatabaseCapabilitiesNotProvided({
      versions,
      required: spaceOptions.destinationContract.requiredCapabilities,
      versionText,
    });
    if (notProvided === undefined) continue;
    const failure = runnerFailure(
      'MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED',
      databaseCapabilitiesNotProvidedText(notProvided),
      { meta: { databaseCapabilitiesNotProvided: notProvided } },
    );
    return notOk(
      withDatabaseUnchanged(
        withFailingSpace(failure.failure, spaceOptions.space ?? spaceOptions.plan.spaceId),
        true,
      ),
    );
  }
  return okVoid();
}
