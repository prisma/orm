import { APP_SPACE_ID, isPrismaContractSpace } from '@internal/framework-components/control';
import {
  type AnyMongoMigrationOperation,
  CollModCommand,
  DropCollectionCommand,
  isMongoDmlOperation,
  RenameCollectionCommand,
} from '@internal/mongo-query-ast/control';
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

/** How to repair the migration that stopped, once `last` is recorded: only the application's own migrations are the user's to change. */
function repairText(stopped: string, last: string): string {
  return `If migration ${JSON.stringify(stopped)} itself has to change, edit its migration.ts and run it with node, and keep the contract it ends at, because another database may already have applied it. Only if that cannot work, delete its directory and plan another with migration plan --from ${last}: without --from, the plan starts at the db ref, which this run did not move. Do not change a recorded migration.`;
}

/**
 * What a failure that stopped a run says of the migrations before the one that stopped, which are
 * recorded, and of the operations an earlier run had already done. `concurrentChange` names what
 * another command changed when that is why the run stopped: no migration needs repair then, and
 * after a moved signature the next run starts wherever the other command left the database. When the write of a migration's record got no answer, it says only how to find out whether the migration is recorded.
 */
export function recordedMigrationsText(
  progress: Readonly<ApplyProgress>,
  space: string,
  concurrentChange: 'signature' | 'policies' | undefined,
): string | undefined {
  if (isPrismaContractSpace(space)) return undefined;
  const { operations, migrations, current, recorded, recording, skipped } = progress;
  const migration = migrations[current];
  const stopped = migrationNameOf(migration);
  const names = namesOf(recorded);
  const last = names.at(-1);
  const undecided = namesOf(recording);
  const sentences: string[] = [];
  if (last !== undefined) {
    const next =
      stopped === undefined || undecided.length > 0 || concurrentChange === 'signature'
        ? ''
        : `, so the next run starts at migration ${JSON.stringify(stopped)}`;
    sentences.push(
      `${migrationsText(names)} finished and ${names.length === 1 ? 'is' : 'are'} recorded${next}.`,
    );
    if (progress.unsignedAtStart) {
      sentences.push(
        'The database had no contract signature before this run and has one now, so do not run db sign.',
      );
    }
    const collections = collectionsWithNewValidator(
      recorded.flatMap(({ start, end }) => operations.slice(start, end)),
    );
    if (collections.length > 0) {
      sentences.push(
        `MongoDB now refuses writes that do not fit the validator ${names.length === 1 ? 'it' : 'they'} gave ${collections.length === 1 ? 'collection' : 'collections'} ${joinedList(collections)}, also from a version of the application that still runs.`,
      );
    }
  }
  if (undecided.length > 0) {
    sentences.push(
      `The error came while this run recorded ${migrationsText(undecided).replace(/^M/, 'm')}, so it cannot tell whether ${undecided.length === 1 ? 'it is' : 'they are'} recorded. See which migrations are applied with migration status before you change one or run the command again.`,
    );
  } else if (migration !== undefined && stopped !== undefined && concurrentChange === undefined) {
    if (skipped > 0) {
      sentences.push(
        `This run skipped ${skipped} of the ${migration.end - migration.start} operations of migration ${JSON.stringify(stopped)}, because the database already held their result, as it does after an earlier run stopped part way.`,
      );
    }
    if (last !== undefined && space === APP_SPACE_ID) sentences.push(repairText(stopped, last));
  }
  return sentences.length === 0 ? undefined : sentences.join(' ');
}
