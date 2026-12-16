import {
  type MigrationRunnerFailure,
  migrationRunnerFailure,
} from '@internal/framework-components/control';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import { describe, expect, it } from 'vitest';
import { prismaContractSpaceRunnerFailureError } from '../../src/utils/prisma-contract-space-failure';

const ownershipCheck =
  'The role that runs this command must have the privileges of the role that owns schema "prisma_contract", because renaming a schema needs them.';

function failedPrecheck(databaseUnchanged: boolean): MigrationRunnerFailure {
  return migrationRunnerFailure(
    'MIGRATION.PRECHECK_FAILED',
    `Operation _prisma.rename-release-candidate-schema failed during precheck: ${ownershipCheck}`,
    {
      why: `Before operation _prisma.rename-release-candidate-schema runs, it checks: ${ownershipCheck}. That check failed on this database.`,
      meta: {
        failingSpace: '_prisma',
        databaseUnchanged,
        failedCheck: {
          operationId: '_prisma.rename-release-candidate-schema',
          phase: 'precheck',
          description: ownershipCheck,
        },
      },
    },
  );
}

const earlierRelease = { earlierReleaseRecords: true };
const freshDatabase = { earlierReleaseRecords: false };

describe('prismaContractSpaceRunnerFailureError', () => {
  it("explains a failed check of the _prisma space's migration by the check's own text, without the runner's operation id or the advice for a user's migration", () => {
    const error = prismaContractSpaceRunnerFailureError(failedPrecheck(true), earlierRelease);

    expect({
      code: error.code,
      message: error.message,
      why: error.why,
      fix: error.fix,
      nextActions: error.nextActions,
      meta: error.meta,
    }).toEqual({
      code: 'MIGRATION.PRECHECK_FAILED',
      message: 'Prisma could not bring the records it keeps for itself in this database up to date',
      why: ownershipCheck,
      fix: `The database is unchanged. Before anything else, Prisma brings the records it keeps for itself in this database up to date, and stopped because this database does not meet the requirement above, which says what the database, or the role that runs the command, must be. The upgrade instructions at ${APP_UPGRADE_GUIDES_URL} say how to meet it; follow them, then run the command again.`,
      nextActions: [
        { kind: 'open-url', label: 'Follow the upgrade instructions', url: APP_UPGRADE_GUIDES_URL },
      ],
      meta: failedPrecheck(true).meta,
    });
  });

  it('says what stays applied when the target could not roll the failure back', () => {
    expect(prismaContractSpaceRunnerFailureError(failedPrecheck(false), earlierRelease).fix).toBe(
      `The operations that ran before the failure stay applied. Before anything else, Prisma brings the records it keeps for itself in this database up to date, and stopped because this database does not meet the requirement above, which says what the database, or the role that runs the command, must be. The upgrade instructions at ${APP_UPGRADE_GUIDES_URL} say how to meet it; follow them, then run the command again.`,
    );
  });

  it('names each object in the way, with its schema, after the check it failed', () => {
    const dependentsCheck =
      'No object outside table "prisma_contract"."marker" may depend on it. Drop each such object, such as a view over the table.';
    const failure = migrationRunnerFailure(
      'MIGRATION.PRECHECK_FAILED',
      'Table "prisma_contract"."marker" cannot be dropped while view public.marker_view depends on it.',
      {
        meta: {
          failingSpace: '_prisma',
          databaseUnchanged: true,
          failedCheck: {
            operationId: '_prisma.rename-release-candidate-schema',
            phase: 'precheck',
            description: dependentsCheck,
          },
          blockingObjects: [
            { kind: 'function', name: 'public.count_markers(prisma_contract.marker[])' },
            { kind: 'view', name: 'public.marker_view' },
          ],
        },
      },
    );

    expect(prismaContractSpaceRunnerFailureError(failure, earlierRelease).why).toBe(
      `${dependentsCheck} In this database, those objects are function public.count_markers(prisma_contract.marker[]) and view public.marker_view.`,
    );
  });

  it('leads with the objects a check found, and points to the upgrade instructions', () => {
    const holdsOnlyCheck =
      'Schema "prisma" must hold nothing but Prisma\'s own tables. Rename it with ALTER SCHEMA "prisma" RENAME TO <other schema>, then run the command again.';
    const failure = migrationRunnerFailure(
      'MIGRATION.PRECHECK_FAILED',
      'Schema "prisma" holds table prisma.widgets, which Prisma did not create.',
      {
        meta: {
          failingSpace: '_prisma',
          databaseUnchanged: true,
          failedCheck: {
            operationId: '_prisma.check-schema-holds-only-prisma-tables',
            phase: 'precheck',
            description: holdsOnlyCheck,
          },
          blockingObjects: [{ kind: 'table', name: 'prisma.widgets' }],
        },
      },
    );

    const error = prismaContractSpaceRunnerFailureError(failure, earlierRelease);

    expect({
      message: error.message,
      why: error.why,
      fix: error.fix,
      nextActions: error.nextActions,
    }).toEqual({
      message: 'Schema "prisma" holds table prisma.widgets, which Prisma did not create.',
      why: `${holdsOnlyCheck} In this database, those objects are table prisma.widgets.`,
      fix: `The database is unchanged. Before anything else, Prisma brings the records it keeps for itself in this database up to date, and stopped because of the objects named above. Deal with them as the explanation says, then run the command again. The upgrade instructions at ${APP_UPGRADE_GUIDES_URL} say more about this check.`,
      nextActions: [
        { kind: 'open-url', label: 'Follow the upgrade instructions', url: APP_UPGRADE_GUIDES_URL },
      ],
    });
  });

  it('names no check when none failed', () => {
    const failure = migrationRunnerFailure(
      'MIGRATION.EXECUTION_FAILED',
      'permission denied for database',
      { meta: { failingSpace: '_prisma', databaseUnchanged: true } },
    );

    expect(prismaContractSpaceRunnerFailureError(failure, earlierRelease)).toMatchObject({
      code: 'MIGRATION.EXECUTION_FAILED',
      message: 'Prisma could not bring the records it keeps for itself in this database up to date',
      why: 'permission denied for database',
      fix: 'The database is unchanged. Before anything else, Prisma brings the records it keeps for itself in this database up to date, and stopped there; correct the cause above and run the command again.',
    });
  });

  describe('on a database that holds no records of an earlier release of Prisma 8', () => {
    it('says to meet the requirement and run the command again, without the upgrade instructions', () => {
      const error = prismaContractSpaceRunnerFailureError(failedPrecheck(true), freshDatabase);

      expect({
        message: error.message,
        why: error.why,
        fix: error.fix,
        nextActions: error.nextActions,
      }).toEqual({
        message:
          'Prisma could not bring the records it keeps for itself in this database up to date',
        why: ownershipCheck,
        fix: 'The database is unchanged. Before anything else, Prisma sets up the records it keeps for itself in this database, and stopped because this database does not meet the requirement above, which says what the database, or the role that runs the command, must be. Meet it, then run the command again, which sets them up.',
        nextActions: [
          {
            kind: 'user-choice',
            label:
              'The database is unchanged. Before anything else, Prisma sets up the records it keeps for itself in this database, and stopped because this database does not meet the requirement above, which says what the database, or the role that runs the command, must be. Meet it, then run the command again, which sets them up.',
          },
        ],
      });
    });

    it('says that running the command again finishes what the failed run left applied', () => {
      expect(prismaContractSpaceRunnerFailureError(failedPrecheck(false), freshDatabase).fix).toBe(
        'The operations that ran before the failure stay applied. Before anything else, Prisma sets up the records it keeps for itself in this database, and stopped because this database does not meet the requirement above, which says what the database, or the role that runs the command, must be. Meet it, then run the command again, which finishes setting them up.',
      );
    });

    it('says to deal with the objects a check found, without the upgrade instructions', () => {
      const tableCheck =
        "A table prisma_config must have no columns but Prisma's. Rename the table, then run the command again.";
      const failure = migrationRunnerFailure(
        'MIGRATION.PRECHECK_FAILED',
        'Table "prisma_config" has column note, which Prisma did not create.',
        {
          meta: {
            failingSpace: '_prisma',
            databaseUnchanged: true,
            failedCheck: {
              operationId: '_prisma.check-prisma-config-columns',
              phase: 'precheck',
              description: tableCheck,
            },
            blockingObjects: [{ kind: 'table column', name: 'prisma_config.note' }],
          },
        },
      );

      const error = prismaContractSpaceRunnerFailureError(failure, freshDatabase);

      expect({ fix: error.fix, nextActions: error.nextActions }).toEqual({
        fix: 'The database is unchanged. Before anything else, Prisma sets up the records it keeps for itself in this database, and stopped because of the objects named above. Deal with them as the explanation says, then run the command again, which sets them up.',
        nextActions: [
          {
            kind: 'user-choice',
            label:
              'The database is unchanged. Before anything else, Prisma sets up the records it keeps for itself in this database, and stopped because of the objects named above. Deal with them as the explanation says, then run the command again, which sets them up.',
          },
        ],
      });
    });
  });
});
