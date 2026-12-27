import type { MigrationRunnerFailure } from '@internal/framework-components/control';
import { docsUrlFor } from '@internal/utils/structured-error';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import { ActionableCliError, type CliStructuredError } from './cli-errors';
import { chooseAction } from './next-actions';
import { listedBlockingObjects } from './runner-failure-advice';
import { whyWithCause } from './why-with-cause';

const BRINGS_RECORDS_UP_TO_DATE =
  'Before anything else, Prisma brings the records it keeps for itself in this database up to date';

/** What the database held before the failed run: `earlierReleaseRecords` is whether an earlier release of Prisma 8 set up its records there: the Prisma contract space's signature, or the records a release candidate kept elsewhere. */
export interface PrismaContractSpaceDatabase {
  readonly earlierReleaseRecords: boolean;
}

/**
 * A failure of the migrations of the Prisma contract space, which every command that changes a database applies first. Those migrations are Prisma's, so none of the advice for a user's own migration fits. Each of their checks states a requirement for the user, so a failed check's description is the explanation. For a database where an earlier release of Prisma 8 set up its records, the upgrade instructions say how to meet it; on a database with no such records, Prisma is setting up its records for the first time, and running the command again once the requirement holds sets them up. When the check names objects it found in the database, the failure's summary says what it found and the explanation says what to do with them, so the summary leads.
 */
export function prismaContractSpaceRunnerFailureError(
  failure: MigrationRunnerFailure,
  database: PrismaContractSpaceDatabase,
): CliStructuredError {
  const unchanged = failure.meta.databaseUnchanged !== false;
  const state = unchanged
    ? 'The database is unchanged.'
    : 'The operations that ran before the failure stay applied.';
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
  const summary =
    failedCheck !== undefined && foundObjects
      ? failure.message
      : 'Prisma could not bring the records it keeps for itself in this database up to date';
  if (failedCheck !== undefined && !database.earlierReleaseRecords) {
    const rerun = `run the command again, which ${unchanged ? 'sets them up' : 'finishes setting them up'}.`;
    const advice = foundObjects
      ? `${state} Before anything else, Prisma sets up the records it keeps for itself in this database, and stopped because of the objects named above. Deal with them as the explanation says, then ${rerun}`
      : `${state} Before anything else, Prisma sets up the records it keeps for itself in this database, and stopped because this database does not meet the requirement above, which says what the database, or the role that runs the command, must be. Meet it, then ${rerun}`;
    const setUpSummary = foundObjects
      ? summary
      : 'Prisma could not set up the records it keeps for itself in this database';
    return new ActionableCliError(failure.code, setUpSummary, {
      why,
      nextActions: [chooseAction(advice)],
      ...common,
    });
  }
  if (failedCheck !== undefined && foundObjects) {
    return new ActionableCliError(failure.code, summary, {
      why: whyWithCause(
        why,
        `${state} ${BRINGS_RECORDS_UP_TO_DATE}, and stopped because of the objects named above.`,
      ),
      nextActions: [
        chooseAction(
          'Deal with the objects named above as the explanation says, then run the command again.',
        ),
        {
          kind: 'open-url',
          label: 'The upgrade instructions say more about this check',
          url: APP_UPGRADE_GUIDES_URL,
        },
      ],
      ...common,
    });
  }
  if (failedCheck !== undefined) {
    return new ActionableCliError(failure.code, summary, {
      why: whyWithCause(
        why,
        `${state} ${BRINGS_RECORDS_UP_TO_DATE}, and stopped because this database does not meet the requirement above, which says what the database, or the role that runs the command, must be.`,
      ),
      nextActions: [
        {
          kind: 'open-url',
          label:
            'The upgrade instructions say how to meet the requirement; follow them, then run the command again',
          url: APP_UPGRADE_GUIDES_URL,
        },
      ],
      ...common,
    });
  }
  return new ActionableCliError(failure.code, summary, {
    why,
    nextActions: [
      chooseAction(
        `${state} ${BRINGS_RECORDS_UP_TO_DATE}, and stopped there; correct the cause above and run the command again.`,
      ),
    ],
    ...common,
  });
}
