import {
  APP_SPACE_ID,
  type DatabasePolicies,
  isPrismaContractSpace,
  type MigrationRunnerFailure,
} from '@internal/framework-components/control';
import {
  type AnyMongoMigrationOperation,
  CollModCommand,
  DropCollectionCommand,
  isMongoDmlOperation,
  RenameCollectionCommand,
} from '@internal/mongo-query-ast/control';
import type { NextAction } from '@internal/utils/structured-error';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import { type Advice, goAroundSteps } from '../mongo-target-errors';
import type { ApplyProgress } from './mongo-apply-progress';
import { joinedList, quotedList } from './mongo-plan-text';
import { migrationNameOf, type PlannedMigration } from './mongo-planned-migrations';

/** Whether MongoDB refuses writes that do not fit the validator `command` sets. */
function refusesWrites(command: CollModCommand): boolean {
  return (
    command.validator !== undefined &&
    Object.keys(command.validator).length > 0 &&
    command.validationAction !== 'warn'
  );
}

/** The collections `operations` give a validator that refuses writes, by the names they have after them. */
function collectionsWithNewValidator(
  operations: readonly AnyMongoMigrationOperation[],
): readonly string[] {
  const collections = new Set<string>();
  for (const operation of operations) {
    if (isMongoDmlOperation(operation)) continue;
    for (const { command } of operation.execute) {
      if (command instanceof CollModCommand) {
        if (refusesWrites(command)) collections.add(command.collection);
        else if (command.validator !== undefined || command.validationAction === 'warn') {
          collections.delete(command.collection);
        }
      }
      if (command instanceof RenameCollectionCommand && collections.delete(command.collection)) {
        collections.add(command.to);
      }
      if (command instanceof DropCollectionCommand) collections.delete(command.collection);
    }
  }
  return [...collections];
}

function namesOf(migrations: readonly PlannedMigration[]): readonly string[] {
  return migrations.flatMap((migration) => migrationNameOf(migration) ?? []);
}

function migrationsText(names: readonly string[]): string {
  return `${names.length === 1 ? 'Migration' : 'Migrations'} ${quotedList(names)}`;
}

const UPGRADE_SECTION = `"mongo-recorded-migrations" in the upgrade instructions (${APP_UPGRADE_GUIDES_URL})`;

const FLAGS = 'with the same --db and --config as this command';

/** `steps` before the steps that `failure` already has, or before `otherwise` when it has none. */
function adviceOf(
  failure: MigrationRunnerFailure,
  steps: readonly NextAction[],
  otherwise: readonly NextAction[],
): Advice {
  const { fix, nextActions } = failure;
  const own = nextActions === undefined ? [...steps, ...otherwise] : steps;
  const text = own
    .map(({ label, url }) => `${label}${url === undefined ? '' : `: ${url}`}.`)
    .join(' ');
  return {
    fix: nextActions === undefined || fix === undefined ? text : `${text} ${fix}`,
    nextActions: nextActions === undefined ? own : [...own, ...nextActions],
  };
}

/**
 * What is at stake, and what to do, when a check stops `db migrate` at the first migration of a run, before anything changed.
 *
 * `db migrate` of 8.0.1 did not record the finished migrations of a run that stopped, so on such a database the check fails for a migration that has finished, and doing what the check says would run it again. The database doesn't show who stopped on it, so this is said whenever several migrations are pending, since a run of 8.0.1 that stopped past its first migration left at least two, and whenever there is no signature.
 *
 * The CLI would advise `db sign`, or a change of the database or the migration, without asking about an earlier stop, so the failure carries its own steps, which the CLI then reports instead. Steps that it already has follow the ones about an earlier stop. The ones about an earlier stop are choices without a command: the runner doesn't know the `--db` and `--config` of the run, and a command without them would act on another database.
 */
export function unrecordedStop(
  failure: MigrationRunnerFailure,
  progress: Readonly<ApplyProgress>,
  space: string,
  policies: DatabasePolicies | undefined,
): { readonly why: string; readonly advice: Advice } | undefined {
  const { startedAt, migrations, current, operationsChangedDatabase } = progress;
  if (
    failure.code !== 'MIGRATION.PRECHECK_FAILED' ||
    startedAt === undefined ||
    operationsChangedDatabase ||
    isPrismaContractSpace(space) ||
    migrationNameOf(migrations[current]) === undefined
  ) {
    return undefined;
  }
  if (startedAt !== null) {
    if (current !== 0 || migrations.length < 2) return undefined;
    const compare = `Otherwise see with db verify how the database differs from the contract, ${FLAGS}`;
    return {
      why: `If db migrate of Prisma 8.0.1 stopped on this database, migrations that finished are not recorded, and running them again can delete documents: ${UPGRADE_SECTION} covers that case.`,
      advice: adviceOf(
        failure,
        [
          {
            kind: 'open-url',
            label:
              'If db migrate of Prisma 8.0.1 ever stopped on this database, first follow "mongo-recorded-migrations" in the upgrade instructions, and run no other Prisma command that changes the database',
            url: APP_UPGRADE_GUIDES_URL,
          },
        ],
        [
          {
            kind: 'user-choice',
            label:
              space === APP_SPACE_ID
                ? `${compare}. Change the database, or the migration if no database has applied it, so that they agree, and run the command again`
                : `${compare}. Change the database so that it fits the migration, which belongs to an extension, and run the command again`,
          },
          ...(space === APP_SPACE_ID ? goAroundSteps('MIGRATION.INVALID_OPERATION_ENTRY') : []),
        ],
      ),
    };
  }
  const ofApplication = space === APP_SPACE_ID;
  const signPermitted = policies === undefined || policies.change.includes('reconcile');
  const signing = signPermitted
    ? ' db sign compares only the schema, so there it can also record data changes that never ran.'
    : '';
  return {
    why: `${ofApplication ? 'The database' : `Contract space ${JSON.stringify(space)}`} has no contract signature. If an earlier db migrate stopped part way on it, migrations that finished may not be recorded, and running them again can delete documents.${signing} ${UPGRADE_SECTION} covers that case.`,
    advice: adviceOf(
      failure,
      [
        {
          kind: 'open-url',
          label:
            'If a db migrate ever stopped part way on this database, first follow "mongo-recorded-migrations" in the upgrade instructions, and run no other Prisma command that changes the database',
          url: APP_UPGRADE_GUIDES_URL,
        },
        {
          kind: 'user-choice',
          label: signPermitted
            ? `If the database was set up another way than with db migrate, and already matches the contract, adopt it with db sign, ${FLAGS}`
            : 'If the database was set up another way than with db migrate, report it to whoever owns the database, because its change policy permits only migrations',
        },
      ],
      [
        {
          kind: 'user-choice',
          label: ofApplication
            ? 'Otherwise do what the message says about the check, and run the command again'
            : 'Otherwise change the database so that it fits the migration, which belongs to an extension, and run the command again',
        },
      ],
    ),
  };
}

/**
 * What to do when a check stops `db migrate` on a database that had no signature when the run began, after this run recorded a migration or an operation changed the database. The CLI goes by the start of the run and would offer `db sign`, which compares only the schema, so it would pass over the data changes that are left. Steps that the failure already has are kept instead of these.
 */
export function stopAfterUnsignedStart(
  failure: MigrationRunnerFailure,
  progress: Readonly<ApplyProgress>,
  space: string,
): { readonly why: string | undefined; readonly advice: Advice | undefined } | undefined {
  const { startedAt, migrations, current, recorded, operationsChangedDatabase } = progress;
  const stopped = migrationNameOf(migrations[current]);
  if (
    failure.code !== 'MIGRATION.PRECHECK_FAILED' ||
    startedAt !== null ||
    (recorded.length === 0 && !operationsChangedDatabase) ||
    isPrismaContractSpace(space) ||
    stopped === undefined
  ) {
    return undefined;
  }
  const change = 'Change what the check names in the database';
  return {
    why:
      recorded.length > 0
        ? undefined
        : 'The database has no contract signature yet, and this run has changed it. db sign compares only the schema, so it can record data changes that have not run.',
    advice:
      failure.nextActions === undefined
        ? adviceOf(
            failure,
            space === APP_SPACE_ID
              ? [
                  {
                    kind: 'user-choice',
                    label: `${change}, or correct migration ${JSON.stringify(stopped)} if no database has applied it. Then run the command again`,
                  },
                  ...goAroundSteps('MIGRATION.INVALID_OPERATION_ENTRY'),
                ]
              : [
                  {
                    kind: 'user-choice',
                    label: `${change} so that it fits the migration, which belongs to an extension, and run the command again`,
                  },
                ],
            [],
          )
        : undefined,
  };
}

/**
 * What a failure that stopped a run says of the migrations before the one that stopped, which are
 * recorded, and of the operations found done. `concurrentChange` names what another command changed
 * when that is why the run stopped: after a moved signature the next run starts wherever the other
 * command left the database. When the write of a migration's record got no answer, it says only
 * where that shows.
 */
export function recordedMigrationsText(
  progress: Readonly<ApplyProgress>,
  space: string,
  concurrentChange: 'signature' | 'policies' | undefined,
): string | undefined {
  const { operations, migrations, current, recorded, recording, skipped, startedAt } = progress;
  if (isPrismaContractSpace(space) || startedAt === undefined) return undefined;
  const migration = migrations[current];
  const stopped = migrationNameOf(migration);
  const names = namesOf(recorded);
  const undecided = namesOf(recording);
  const nextRun =
    stopped === undefined || undecided.length > 0 || concurrentChange === 'signature'
      ? undefined
      : `the next run starts at migration ${JSON.stringify(stopped)}`;
  const sentences: string[] = [];
  if (names.length > 0) {
    const are = names.length === 1 ? 'is' : 'are';
    sentences.push(
      `${migrationsText(names)} ${are} recorded${nextRun === undefined ? '' : `, so ${nextRun}`}.`,
    );
    if (startedAt === null) {
      sentences.push(
        'The database has a contract signature now. db sign compares only the schema, so it can record data changes that have not run.',
      );
    }
  } else if (startedAt !== null && nextRun !== undefined) {
    sentences.push(`The database is recorded at contract ${startedAt}, so ${nextRun} again.`);
  }
  if (undecided.length > 0) {
    const one = undecided.length === 1;
    sentences.push(
      `This run stopped while it recorded ${one ? 'migration' : 'migrations'} ${quotedList(undecided)}. Whether ${one ? 'it is' : 'they are'} recorded is not known here; migration status shows it.`,
    );
  } else if (migration !== undefined && stopped !== undefined && concurrentChange === undefined) {
    if (skipped > 0) {
      sentences.push(
        `This run skipped ${skipped} of the ${migration.end - migration.start} operations of migration ${JSON.stringify(stopped)}, whose result the database already held.`,
      );
    }
  }
  const applied = [
    ...recorded.filter((done) => migrationNameOf(done) !== undefined),
    ...(migration === undefined || stopped === undefined
      ? []
      : [{ start: migration.start, end: progress.finished }]),
  ];
  const collections = collectionsWithNewValidator(
    applied.flatMap(({ start, end }) => operations.slice(start, end)),
  );
  if (collections.length > 0 && concurrentChange !== 'signature') {
    sentences.push(
      `MongoDB now refuses writes to ${collections.length === 1 ? 'collection' : 'collections'} ${joinedList(collections)} that do not fit the new validator, also from a version of the application that still runs.`,
    );
  }
  return sentences.length === 0 ? undefined : sentences.join(' ');
}
