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
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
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

/**
 * How to repair the migration that stopped, planned from `from`, the last recorded migration or the recorded contract: only the application's own migrations are the user's to change. Without `--from`, a plan starts at the `db` ref, which a run that stopped did not move.
 */
function repairText(stopped: string, from: string): string {
  return `If ${JSON.stringify(stopped)} itself has to change, edit its migration.ts, run it with node, and keep the contract it ends at. Only if that cannot work, plan another with migration plan --from ${from}, then delete the directory of ${JSON.stringify(stopped)}. Do not change a recorded migration.`;
}

/** Where the upgrade instructions say how to correct a database on which 8.0.1 stopped. */
export const UPGRADE_SECTION = `"mongo-recorded-migrations" in the upgrade instructions (${APP_UPGRADE_GUIDES_URL})`;

/**
 * What to consider before the advice of a check that stops `db migrate` at the first migration of a run, before anything changed.
 *
 * `db migrate` of 8.0.1 did not record the finished migrations of a run that stopped, so on such a database the check fails for a migration that has finished, and the check's own advice would run it again. The signature doesn't show who wrote it, so this is said whenever several migrations are pending: a run of 8.0.1 that stopped past its first migration left at least two. A record of an unfinished migration shows that a later release stopped there.
 *
 * A database without a signature may instead be ahead of the migrations, and `db sign` adopts it, where the change policy permits `reconcile` (ADR 320). `db sign` compares only the schema, so after a stop it would record a migration whose data changes never finished. The text names options and not a whole command, which only the CLI can print; it goes when the CLI says this (TML-4499).
 */
export function adviceBeforeRepair(
  failure: MigrationRunnerFailure,
  progress: Readonly<ApplyProgress>,
  space: string,
  policies: DatabasePolicies | undefined,
): string | undefined {
  const { startedAt, migrations, current, operationsChangedDatabase, resumed } = progress;
  if (
    resumed ||
    failure.code !== 'MIGRATION.PRECHECK_FAILED' ||
    startedAt === undefined ||
    operationsChangedDatabase ||
    isPrismaContractSpace(space) ||
    migrationNameOf(migrations[current]) === undefined
  ) {
    return undefined;
  }
  if (startedAt !== null) {
    return current === 0 && migrations.length > 1
      ? `If db migrate of Prisma 8.0.1 stopped on this database, first follow ${UPGRADE_SECTION}.`
      : undefined;
  }
  if (space !== APP_SPACE_ID) return undefined;
  const signPermitted = policies === undefined || policies.change.includes('reconcile');
  const adopt = signPermitted
    ? 'adopt it with db sign, with the same --db and --config as this command. If a db migrate stopped on it, do not sign it, or the data changes that are left never run; if that was Prisma 8.0.1,'
    : 'change nothing, and report it to whoever owns the database. If db migrate of Prisma 8.0.1 stopped on it,';
  return `The database has no contract signature. If it was set up without db migrate and already matches the contract, ${adopt} first follow ${UPGRADE_SECTION}. Otherwise go on as follows.`;
}

/**
 * What a failure that stopped a run says of the migrations before the one that stopped, which are
 * recorded, and of the operations found done. `concurrentChange` names what another command changed
 * when that is why the run stopped: no migration needs repair then, and after a moved signature the
 * next run starts wherever the other command left the database. When the write of a migration's
 * record got no answer, it says only how to find out whether the migration is recorded.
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
  const from = names.at(-1) ?? startedAt;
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
      sentences.push('The database has a contract signature now, so do not run db sign.');
    }
  } else if (startedAt !== null && nextRun !== undefined) {
    sentences.push(`The database is recorded at contract ${startedAt}, so ${nextRun} again.`);
  }
  if (undecided.length > 0) {
    const one = undecided.length === 1;
    sentences.push(
      `This run stopped while it recorded ${one ? 'migration' : 'migrations'} ${quotedList(undecided)}. Before you change a migration or run the command again, see with migration status whether ${one ? 'it is' : 'they are'} applied.`,
    );
  } else if (migration !== undefined && stopped !== undefined && concurrentChange === undefined) {
    if (skipped > 0) {
      sentences.push(
        `This run skipped ${skipped} of the ${migration.end - migration.start} operations of migration ${JSON.stringify(stopped)}, whose result the database already held.`,
      );
    }
    if (from !== null && space === APP_SPACE_ID) sentences.push(repairText(stopped, from));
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
