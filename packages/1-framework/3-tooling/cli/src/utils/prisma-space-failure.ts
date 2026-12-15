import {
  type MigrationRunnerFailure,
  migrationRunnerFailure,
} from '@internal/framework-components/control';
import { ifDefined } from '@internal/utils/defined';
import { docsUrlFor } from '@internal/utils/structured-error';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import { ActionableCliError, type CliStructuredError } from './cli-errors';
import { chooseAction } from './next-actions';
import { listedBlockingObjects } from './runner-failure-advice';

const followTheUpgradeInstructions = {
  kind: 'open-url',
  label: 'Follow the upgrade instructions',
  url: APP_UPGRADE_GUIDES_URL,
} as const;

/**
 * A failure of the migrations of the Prisma space, which every command that changes a database applies first. Those migrations are Prisma's, so none of the advice for a user's own migration fits. Each of their checks states a requirement for the user, so a failed check's description is the explanation, and the upgrade instructions say how to meet it. When the check names objects it found in the database, the failure's summary says what it found and the explanation says what to do with them, so the summary leads.
 */
export function prismaSpaceRunnerFailureError(failure: MigrationRunnerFailure): CliStructuredError {
  const state =
    failure.meta.databaseUnchanged === false
      ? 'The operations that ran before the failure stay applied.'
      : 'The database is unchanged.';
  const { failedCheck, blockingObjects } = failure.meta;
  const foundObjects = blockingObjects !== undefined && blockingObjects.length > 0;
  const inTheWay = foundObjects
    ? ` In this database, those objects are ${listedBlockingObjects(blockingObjects)}.`
    : '';
  const why =
    failedCheck !== undefined
      ? `${failedCheck.description}${inTheWay}`
      : (failure.why ?? failure.message);
  const common = { meta: failure.meta, docsUrl: docsUrlFor(failure.code), cause: failure };
  if (failedCheck !== undefined && foundObjects) {
    return new ActionableCliError(failure.code, failure.message, {
      why,
      fix: `${state} Prisma sets up the records it keeps for itself, or brings them up to date, before anything else, and stopped because of the objects named above. Deal with them as the explanation says, then run the command again. The upgrade instructions at ${APP_UPGRADE_GUIDES_URL} say more about this check.`,
      nextActions: [followTheUpgradeInstructions],
      ...common,
    });
  }
  const next =
    failedCheck !== undefined
      ? `stopped because this database does not meet the requirement above, which says what the database, or the role that runs the command, must be. The upgrade instructions at ${APP_UPGRADE_GUIDES_URL} say how to meet it; follow them, then run the command again.`
      : 'stopped there; correct the cause above and run the command again.';
  const fix = `${state} Prisma brings the records it keeps for itself up to date before anything else, and ${next}`;
  return new ActionableCliError(
    failure.code,
    'The records Prisma keeps for itself in this database could not be brought up to date',
    {
      why,
      fix,
      nextActions: [failedCheck !== undefined ? followTheUpgradeInstructions : chooseAction(fix)],
      ...common,
    },
  );
}

const PRISMA_SPACE_BROUGHT_UP_TO_DATE =
  'Before the apply, Prisma brought the records it keeps for itself in this database up to date, and that change stays.';

/**
 * The failure of an apply that came after the command brought the Prisma space up to date, saying so. The runner's own outcome covers only its apply, so on its own it would tell a user whose database was refused that nothing changed.
 */
export function withPrismaSpaceBroughtUpToDate(
  failure: MigrationRunnerFailure,
): MigrationRunnerFailure {
  const noted = migrationRunnerFailure(failure.code, failure.message, {
    why:
      failure.why === undefined
        ? PRISMA_SPACE_BROUGHT_UP_TO_DATE
        : `${failure.why} ${PRISMA_SPACE_BROUGHT_UP_TO_DATE}`,
    meta: failure.meta,
    ...ifDefined('cause', failure.cause),
  });
  if (failure.stack !== undefined) noted.stack = failure.stack;
  return noted;
}
