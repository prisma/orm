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
import {
  type Advice,
  adviceOfSteps,
  choice,
  FLAGS,
  goAroundSteps,
  SIGN_FLAGS,
} from '../mongo-target-errors';
import type { ApplyProgress } from './mongo-apply-progress';
import { joinedList, quotedList } from './mongo-plan-text';
import { migrationNameOf, type PlannedMigration } from './mongo-planned-migrations';

/** The collections `operations` give a validator that refuses writes, by the names they have after them. */
function collectionsWithNewValidator(
  operations: readonly AnyMongoMigrationOperation[],
): readonly string[] {
  /** For each collection that got a validator, whether MongoDB refuses writes that do not fit it. */
  const refuses = new Map<string, boolean>();
  for (const operation of operations) {
    if (isMongoDmlOperation(operation)) continue;
    for (const { command } of operation.execute) {
      if (command instanceof CollModCommand) {
        const { collection, validator, validationAction } = command;
        const before = refuses.get(collection);
        if (validator !== undefined && Object.keys(validator).length === 0) {
          refuses.delete(collection);
        } else if (validator !== undefined || before !== undefined) {
          refuses.set(
            collection,
            validationAction === undefined ? (before ?? true) : validationAction !== 'warn',
          );
        }
      }
      if (command instanceof RenameCollectionCommand) {
        const moved = refuses.get(command.collection);
        if (refuses.delete(command.collection) && moved !== undefined)
          refuses.set(command.to, moved);
      }
      if (command instanceof DropCollectionCommand) refuses.delete(command.collection);
    }
  }
  return [...refuses].flatMap(([collection, refused]) => (refused ? [collection] : []));
}

function namesOf(migrations: readonly PlannedMigration[]): readonly string[] {
  return migrations.flatMap((migration) => migrationNameOf(migration) ?? []);
}

function migrationsText(names: readonly string[]): string {
  return `${names.length === 1 ? 'Migration' : 'Migrations'} ${quotedList(names)}`;
}

const UPGRADE_SECTION = `"mongo-recorded-migrations" in the upgrade instructions (${APP_UPGRADE_GUIDES_URL})`;

/** The words of a step after a condition. */
function continued(label: string): string {
  return /^(?!Prisma\b)[A-Z][a-z]*\b/.test(label)
    ? `${label.charAt(0).toLowerCase()}${label.slice(1)}`
    : label;
}

/** `steps`, each beginning with `condition`: somebody may read only one of them. */
function under(condition: string, steps: readonly NextAction[]): readonly NextAction[] {
  return steps.map((step) => ({ ...step, label: `${condition}: ${continued(step.label)}` }));
}

/** `first`, the step about an earlier stop, and then `steps` under `condition`, that there was no such stop. */
function adviceAfter(first: NextAction, condition: string, steps: readonly NextAction[]): Advice {
  return adviceOfSteps([first, ...under(condition, steps)]);
}

/**
 * What a stop says when the run found out only afterwards, while it recorded migrations, that another command had moved the signature. The stop's own text can say to run the command again, which must wait for the other command, so `lead` comes before it, and the steps are the stop's own, under that condition, and those about the other command.
 */
export function stopBesideOtherCommand(
  message: string,
  { fix, nextActions }: Partial<Advice>,
  { foundAfterStop }: Readonly<ApplyProgress>,
): { readonly lead: string; readonly advice: Advice } | undefined {
  if (foundAfterStop?.of !== 'signature') return undefined;
  const own = nextActions ?? (fix === undefined ? [] : [choice(fix.replace(/\.$/, ''))]);
  return {
    lead: 'Another command changed this database at the same time. If that one stopped with an error, first do what its error says. Run the command again only once it has ended.',
    advice: adviceOfSteps([
      ...(own.length === 0
        ? [
            choice(
              `Once the other command has ended, and what its error says is done if it stopped with one, fix what stopped this run: ${message.replace(/\.$/, '')}`,
            ),
          ]
        : under(
            'Only once the other command has ended, what its error says is done if it stopped with one, and the schema and the data are as they should be',
            own,
          )),
      ...(foundAfterStop.nextActions ?? []),
    ]),
  };
}

/** Whether the run began on a database without a signature, and has recorded a migration or changed the database since. `db sign` would then pass over the data changes that are left. */
export function changedSinceUnsignedStart(progress: Readonly<ApplyProgress>): boolean {
  const { startedAt, recorded, operationsChangedDatabase } = progress;
  return startedAt === null && (recorded.length > 0 || operationsChangedDatabase);
}

/**
 * Whether the runner itself gives the steps when a check stops the run where `progress` stands: on a database that had no signature when the run began, and when a stop of 8.0.1 may explain the failed check. A failed check then carries its remedy as steps.
 */
export function givesOwnSteps(progress: Readonly<ApplyProgress>, space: string): boolean {
  const { startedAt, migrations, current, operationsChangedDatabase } = progress;
  if (
    startedAt === undefined ||
    isPrismaContractSpace(space) ||
    migrationNameOf(migrations[current]) === undefined
  ) {
    return false;
  }
  return startedAt === null || (migrations.length > 1 && !operationsChangedDatabase);
}

/**
 * What is at stake, and what to do, when a check stops `db migrate` before an operation of the run changed the database. The run may have found migrations done and recorded them: finished migrations without a record are what a stop of 8.0.1 leaves.
 *
 * `db migrate` of 8.0.1 did not record the finished migrations of a run that stopped, so on such a database the check fails for a migration that has finished, and doing what the check says would run it again. The database doesn't show who stopped on it, so this is said whenever several migrations are pending, since a run of 8.0.1 that stopped past its first migration left at least two, and whenever there is no signature.
 *
 * The CLI would advise `db sign`, or a change of the database or the migration, without asking about an earlier stop, so the failure carries its own steps, which the CLI then reports instead. The remedy of the failed check follows the ones about an earlier stop. None holds a command to copy that acts on the database: the runner doesn't know the values of `--db` and `--config`, and a command without them would act on another database. So a step names such a command in words, and says that it takes the same flags. `contract emit` is a command, and its label says when it needs `--config`.
 */
export function unrecordedStop(
  failure: MigrationRunnerFailure,
  progress: Readonly<ApplyProgress>,
  space: string,
  policies: DatabasePolicies | undefined,
): { readonly why: string; readonly advice: Advice } | undefined {
  if (
    failure.code !== 'MIGRATION.PRECHECK_FAILED' ||
    progress.operationsChangedDatabase ||
    !givesOwnSteps(progress, space)
  ) {
    return undefined;
  }
  const remedy = failure.nextActions ?? [];
  if (progress.startedAt !== null) {
    return {
      why: `If db migrate of Prisma 8.0.1 stopped on this database, migrations that finished are not recorded, and running them again can delete documents: ${UPGRADE_SECTION} covers that case.`,
      advice: adviceAfter(
        {
          kind: 'open-url',
          label:
            'If db migrate of Prisma 8.0.1 ever stopped on this database, first follow "mongo-recorded-migrations" in the upgrade instructions, and run no other Prisma command that changes the database',
          url: APP_UPGRADE_GUIDES_URL,
        },
        'If db migrate of Prisma 8.0.1 never stopped on this database',
        [
          ...remedy,
          {
            kind: 'user-choice',
            label: `To see how the database differs from the contract, run db verify, ${FLAGS}`,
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
    advice: adviceAfter(
      {
        kind: 'open-url',
        label:
          'If a db migrate ever stopped part way on this database, first follow "mongo-recorded-migrations" in the upgrade instructions, and run no other Prisma command that changes the database',
        url: APP_UPGRADE_GUIDES_URL,
      },
      'If no db migrate ever stopped part way on this database',
      [
        {
          kind: 'user-choice',
          label: signPermitted
            ? `If it was set up another way than with db migrate, and already matches the contract, adopt it with db sign, ${SIGN_FLAGS}`
            : 'If it was set up another way than with db migrate, report it to whoever owns the database, because its change policy permits only migrations',
        },
        ...remedy,
        ...(ofApplication ? goAroundSteps('MIGRATION.INVALID_OPERATION_ENTRY') : []),
      ],
    ),
  };
}

/**
 * What to do when a check stops `db migrate` on a database that had no signature when the run began, after this run recorded a migration or an operation changed the database. The CLI goes by the start of the run and would offer `db sign`, which compares only the schema, so it would pass over the data changes that are left. The steps are the remedy of the failed check instead, each with the condition that the operations without a check can run again.
 */
export function stopAfterUnsignedStart(
  failure: MigrationRunnerFailure,
  progress: Readonly<ApplyProgress>,
  space: string,
): { readonly why: string | undefined; readonly advice: Advice } | undefined {
  const { migrations, current, recorded, operations, finished } = progress;
  const migration = migrations[current];
  if (
    failure.code !== 'MIGRATION.PRECHECK_FAILED' ||
    !changedSinceUnsignedStart(progress) ||
    isPrismaContractSpace(space) ||
    migration === undefined ||
    migrationNameOf(migration) === undefined
  ) {
    return undefined;
  }
  const runsAgain = operations
    .slice(migration.start, finished)
    .some(({ postcheck }) => postcheck.length === 0);
  const remedy = failure.nextActions ?? [];
  return {
    why:
      recorded.length > 0
        ? undefined
        : 'The database has no contract signature yet, and this run has changed it. db sign compares only the schema, so it can record data changes that have not run.',
    advice: adviceOfSteps([
      ...(runsAgain
        ? under(
            'Only if the ops without a check that this migration has already run, such as a dropCollection, can run again without harm',
            remedy,
          )
        : remedy),
      ...(space === APP_SPACE_ID ? goAroundSteps('MIGRATION.INVALID_OPERATION_ENTRY') : []),
    ]),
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
        `This run skipped ${skipped} of the ${migration.end - migration.start} ops of migration ${JSON.stringify(stopped)}, whose result the database already held.`,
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
