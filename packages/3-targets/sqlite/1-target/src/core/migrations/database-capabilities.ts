import type { Contract } from '@internal/contract/types';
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
import type { SqlControlDriverInstance, SqlStorage } from '@internal/sql-contract/types';
import { SqlSchemaIR, type SqlSchemaIRNode } from '@internal/sql-schema-ir/types';
import { notOk, okVoid, type Result } from '@internal/utils/result';
import { readSqliteVersionText, SQLITE_VERSION_QUERY } from '../database-version';

/** What a SQLite library whose version text is `versionText` does not provide of `required`, by `table`, or `undefined` when it provides it all. */
export function sqliteDatabaseCapabilitiesNotProvided(input: {
  readonly table: CapabilitiesByVersion;
  readonly required: readonly string[];
  readonly versionText: string | undefined;
}): DatabaseCapabilitiesNotProvided | undefined {
  return databaseCapabilitiesNotProvidedByVersion({
    database: 'SQLite',
    table: input.table,
    required: input.required,
    databaseVersion:
      input.versionText === undefined ? undefined : parseDatabaseVersion(input.versionText),
    versionQuery: SQLITE_VERSION_QUERY,
  });
}

/** The signing hook for `table`: what the introspected schema's SQLite version does not provide of what the contract requires. */
export function sqliteDatabaseCapabilitiesNotProvidedHook(table: CapabilitiesByVersion) {
  return (input: {
    readonly contract: Contract<SqlStorage>;
    readonly schema: SqlSchemaIRNode;
  }): DatabaseCapabilitiesNotProvided | undefined =>
    sqliteDatabaseCapabilitiesNotProvided({
      table,
      required: input.contract.requiredCapabilities,
      versionText: input.schema instanceof SqlSchemaIR ? input.schema.databaseVersion : undefined,
    });
}

/**
 * Refuses a database that does not provide a capability some space's destination contract requires of it. It reads the SQLite version once and checks every space before any space runs, so a refused run changes nothing.
 */
export async function ensureSqliteDatabaseProvidesCapabilities<TargetDetails>(
  driver: SqlControlDriverInstance<string>,
  perSpaceOptions: ReadonlyArray<SqlMigrationRunnerExecuteOptions<TargetDetails>>,
  table: CapabilitiesByVersion,
): Promise<Result<void, SqlMigrationRunnerFailure>> {
  const versionText = await readSqliteVersionText(driver);
  for (const spaceOptions of perSpaceOptions) {
    const notProvided = sqliteDatabaseCapabilitiesNotProvided({
      table,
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
