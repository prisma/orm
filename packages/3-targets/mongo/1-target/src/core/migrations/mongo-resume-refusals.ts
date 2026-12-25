import type {
  FinishedOperation,
  UnfinishedMigration,
} from '@internal/family-mongo/control-adapter';
import {
  APP_SPACE_ID,
  type MigrationRunnerFailure,
  migrationRunnerFailure,
} from '@internal/framework-components/control';
import { ifDefined } from '@internal/utils/defined';
import type { MongoMigrationRunnerErrorCode } from '../mongo-target-errors';
import { EXTENSION_MIGRATION_TEXT, joinedList, quotedList } from './mongo-plan-text';
import type { AfterRepeatedCopy, CopyBehind, Resume } from './mongo-resume';

type Refusal = MigrationRunnerFailure & { readonly code: MongoMigrationRunnerErrorCode };
type ResumeRefusal = Exclude<Resume, { readonly kind: 'resume' }>;

function commandText(command: FinishedOperation['commands'][number]): string {
  const { kind, collection = 'a collection', to, copiesInto } = command;
  if (kind === 'dropCollection') return `drops ${collection}`;
  if (kind === 'createCollection') return `creates ${collection}`;
  if (to !== undefined) return `renames ${collection} to ${to}`;
  if (copiesInto !== undefined) return `copies ${collection} into ${copiesInto.collection}`;
  return `works on ${collection}`;
}

/** The operation by its id, with what it does, since two operations can have the same id. */
function named({ id, commands }: FinishedOperation): string {
  return `${id} (${[...new Set(commands.map(commandText))].join(', then ')})`;
}

/** The statement that removes the record, so that the migration runs from its first operation again. */
function removalStatement(space: string): string {
  return `db.prisma_signatures.updateOne({ _id: ${JSON.stringify(space)} }, { $unset: { unfinishedMigration: "" } })`;
}

function fromTheStartText(space: string): string {
  return `If you restored the database, with every collection, to what it was before the migration first ran, let it run from its start: remove the record of the unfinished migration in mongosh with ${removalStatement(space)}, and run the command again. In any other case that repeats the finished drops and copies, which can delete documents.`;
}

function changeText(space: string, change: string): string {
  return space === APP_SPACE_ID
    ? `${change} in its migration.ts, run that file with node, and run the command again.`
    : `${EXTENSION_MIGRATION_TEXT}. Go back to the version of the extension that began this migration, or install one whose migration fits.`;
}

/** How to go on after the copy: compare first, then make visible to the run that nothing is left. A copy that reads its own target would double the documents, so no check helps it. */
function copyWayOnText(
  { copy, source, target, removal, leftOut }: CopyBehind,
  space: string,
): string {
  const into =
    target.database === undefined ? target.collection : `${target.database}.${target.collection}`;
  const compare = `Stop the writes to ${source}. Compare it with ${into}, and copy into ${into} what changed in ${source} since: new documents, changes and deletions.${leftOut === undefined ? '' : ` Operation ${named(leftOut)} has already changed what was copied, and does not run again: make its change to each document you copy.`}`;
  const [command] = copy.commands;
  if (command?.collection === target.collection || space !== APP_SPACE_ID) {
    return `${compare} Then delete from ${source} what ${removal.id} would delete there, in mongosh, and run the command again: it goes on when nothing is left there to delete.`;
  }
  return `${compare} Then give the copy a check in migration.ts that finds the documents of ${source} that are missing in ${into}, as MIGRATION.PRECHECK_FAILED in the error reference shows, and leave its commands as they are. Run that file with node, and run the command again: it goes on when the check finds none.`;
}

function reasonOf(resume: ResumeRefusal, name: string, space: string) {
  switch (resume.kind) {
    case 'operationGone':
      return {
        summary: `operation ${named(resume.operation)} has finished, but migration ${JSON.stringify(name)} no longer has it in its place`,
        why: `An earlier run finished it and then stopped, so the database has already changed. ${changeText(space, 'Put the operation back, with the same commands and in the same order among the finished ones,')}${space === APP_SPACE_ID ? ' If you have not changed the operation, running migration.ts again with another release may have written it in another form: restore ops.json and migration.json of this migration from version control.' : ''} You can change the operations that have not run, and those whose check shows what is left to do.`,
        meta: { operationId: resume.operation.id },
      };
    case 'operationInserted':
      return {
        summary: `operation ${named(resume.operation)} has not run, but comes before ${named(resume.before)}, which has finished`,
        why: `Since that operation finished, the name means another collection, or none, so the new operation would change the wrong documents. ${changeText(space, `Move ${resume.operation.id} behind ${resume.before.id}, and give it the name its collection has there,`)}`,
        meta: { operationId: resume.operation.id },
      };
    case 'collectionsReplaced': {
      const names = resume.collections.map((collection) => collection.name);
      const one = names.length === 1;
      return {
        summary: `${one ? 'collection' : 'collections'} ${joinedList(names)} ${one ? 'is' : 'are'} missing or ${one ? 'is not the one' : 'are not those'} that the finished operations left`,
        why: `Somebody renamed, dropped, replaced or restored ${one ? 'it' : 'them'} since an earlier run stopped, so the finished operations no longer describe the database. If ${one ? 'it was' : 'one was'} renamed, for example back to its old name, undo that rename and run the command again. ${fromTheStartText(space)} If neither fits, change nothing, and compare the database with a backup.`,
        meta: { collections: names },
      };
    }
    case 'copyBehind': {
      const { copy, source, target, removal, leftOut } = resume;
      return {
        summary: `collection ${target.collection} may lack documents that were written to ${source} after it was copied`,
        why: `Operation ${named(copy)} finished in an earlier run, which then stopped. It has no check, so this command can't tell whether ${source} has got documents since, and ${named(removal)} would delete them. ${copyWayOnText(resume, space)}`,
        meta: {
          operationId: copy.id,
          ...ifDefined('laterOperationId', leftOut?.id),
          collections: [source, target.collection],
        },
      };
    }
  }
}

/** The failure of a run that can't go on where an earlier one stopped. It has changed nothing. */
export function resumeRefusal(
  resume: ResumeRefusal,
  { migration }: Pick<UnfinishedMigration, 'migration'>,
  name: string,
  space: string,
): Refusal {
  const { summary, why, meta } = reasonOf(resume, name, space);
  const other =
    migration.name === name
      ? ''
      : ` The earlier run applied it from migration ${quotedList([migration.name])}.`;
  return migrationRunnerFailure('MIGRATION.PRECHECK_FAILED', `Nothing was changed: ${summary}`, {
    why: `${why}${other}`,
    meta: { reason: resume.kind, spaceId: space, ...meta },
  });
}

/** The failure of a run that has to repeat a copy, when that would leave the documents copied now without what a later operation did. */
export function repeatedCopyRefusal(
  copy: FinishedOperation,
  { operation }: Extract<AfterRepeatedCopy, { readonly kind: 'operationLeftOut' }>,
  space: string,
): Refusal {
  return migrationRunnerFailure(
    'MIGRATION.PRECHECK_FAILED',
    `Operation ${copy.id} stopped: it has documents left to copy, but ${named(operation)} has already changed what it copied before`,
    {
      why: `${operation.id} has no check of its own that could tell, so it does not run again, and the documents copied now would stay without its change. Stop the writes to the collection the copy reads. Copy the missing documents by hand, make the change of ${operation.id} to them, and run the command again. The check of ${copy.id} then finds nothing left.`,
      meta: {
        reason: 'operationLeftOut',
        spaceId: space,
        operationId: copy.id,
        laterOperationId: operation.id,
      },
    },
  );
}
