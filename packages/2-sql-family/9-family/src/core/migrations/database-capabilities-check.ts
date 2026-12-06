import {
  type DatabaseCapabilitiesNotProvided,
  databaseCapabilitiesNotProvidedText,
  withDatabaseUnchanged,
  withFailingSpace,
} from '@internal/framework-components/control';
import { notOk, okVoid, type Result } from '@internal/utils/result';
import { runnerFailure } from './plan-helpers';
import type { SqlMigrationRunnerExecuteOptions, SqlMigrationRunnerFailure } from './types';

/**
 * Refuses the run when the database does not provide a capability some space's destination contract requires. Every space is checked before any runs, so a refused run changes nothing.
 */
export function checkSpacesDatabaseCapabilities<TargetDetails>(
  perSpaceOptions: ReadonlyArray<SqlMigrationRunnerExecuteOptions<TargetDetails>>,
  notProvided: (required: readonly string[]) => DatabaseCapabilitiesNotProvided | undefined,
): Result<void, SqlMigrationRunnerFailure> {
  for (const spaceOptions of perSpaceOptions) {
    const finding = notProvided(spaceOptions.destinationContract.requiredCapabilities);
    if (finding === undefined) continue;
    const failure = runnerFailure(
      'MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED',
      databaseCapabilitiesNotProvidedText(finding),
      { meta: { databaseCapabilitiesNotProvided: finding } },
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
