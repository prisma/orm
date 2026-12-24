import { APP_SPACE_ID, isPrismaContractSpace } from '@internal/framework-components/control';
import {
  type AnyMongoMigrationOperation,
  CollModCommand,
  DropCollectionCommand,
  isMongoDmlOperation,
  RenameCollectionCommand,
} from '@internal/mongo-query-ast/control';
import type { ApplyProgress } from './mongo-apply-progress';
import { type MigrationStep, migrationNameOf } from './mongo-migration-steps';
import { joinedList, quotedList } from './mongo-plan-text';

/** The collections whose validator `operations` changed, by the names they have after them. */
function collectionsWithChangedValidator(
  operations: readonly AnyMongoMigrationOperation[],
): readonly string[] {
  const changed = new Set<string>();
  for (const operation of operations) {
    if (isMongoDmlOperation(operation)) continue;
    for (const { command } of operation.execute) {
      if (command instanceof CollModCommand && command.validator !== undefined) {
        changed.add(command.collection);
      }
      if (command instanceof RenameCollectionCommand && changed.delete(command.collection)) {
        changed.add(command.to);
      }
      if (command instanceof DropCollectionCommand) changed.delete(command.collection);
    }
  }
  return [...changed];
}

function namesOf(steps: readonly MigrationStep[]): readonly string[] {
  return steps.flatMap((step) => migrationNameOf(step) ?? []);
}

/** How to repair the migration that stopped, once `last` is recorded: only the application's own migrations are the user's to change. */
function repairText(stopped: string, last: string): string {
  return `If migration ${JSON.stringify(stopped)} itself has to change, edit its migration.ts and run it with node, and keep the contract it ends at, because another database may already have applied it. Only if that cannot work, delete its directory and plan another with migration plan --from ${last}: without --from, the plan starts at the db ref, which this run did not move. Do not change a recorded migration.`;
}

/**
 * What a failure that stopped a run says of the migrations before the one that stopped, which are
 * recorded, and of the operations an earlier run had already done. `concurrentChange` names what
 * another command changed when that is why the run stopped: no migration needs repair then, and
 * after a moved signature the next run starts wherever the other command left the database.
 */
export function recordedMigrationsText(
  progress: Readonly<ApplyProgress>,
  space: string,
  concurrentChange: 'signature' | 'policies' | undefined,
): string | undefined {
  if (isPrismaContractSpace(space)) return undefined;
  const { operations, migrations, current, recorded, skipped } = progress;
  const step = migrations[current];
  const stopped = migrationNameOf(step);
  const names = namesOf(recorded);
  const last = names.at(-1);
  const sentences: string[] = [];
  if (last !== undefined) {
    const one = names.length === 1;
    const next =
      stopped === undefined || concurrentChange === 'signature'
        ? ''
        : `, so the next run starts at migration ${JSON.stringify(stopped)}`;
    sentences.push(
      `${one ? 'Migration' : 'Migrations'} ${quotedList(names)} finished and ${one ? 'is' : 'are'} recorded${next}.`,
    );
    const collections = collectionsWithChangedValidator(
      recorded.flatMap(({ start, end }) => operations.slice(start, end)),
    );
    if (collections.length > 0) {
      sentences.push(
        `${one ? 'It' : 'They'} changed the validator of ${collections.length === 1 ? 'collection' : 'collections'} ${joinedList(collections)}: MongoDB now refuses writes that do not fit it, also from a version of the application that still runs.`,
      );
    }
  }
  if (step !== undefined && stopped !== undefined && concurrentChange === undefined) {
    if (skipped > 0) {
      sentences.push(
        `This run skipped ${skipped} of the ${step.end - step.start} operations of migration ${JSON.stringify(stopped)}, because the database already held their result, as it does after an earlier run stopped part way.`,
      );
    }
    if (last !== undefined && space === APP_SPACE_ID) sentences.push(repairText(stopped, last));
  }
  return sentences.length === 0 ? undefined : sentences.join(' ');
}
