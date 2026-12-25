import { removeRecordStatement } from '@internal/family-mongo/control';
import type {
  FinishedOperation,
  UnfinishedMigration,
} from '@internal/family-mongo/control-adapter';
import {
  APP_SPACE_ID,
  type MigrationRunnerFailure,
  migrationRunnerFailure,
} from '@internal/framework-components/control';
import {
  type AnyMongoMigrationOperation,
  CreateCollectionCommand,
  DropCollectionCommand,
  RenameCollectionCommand,
} from '@internal/mongo-query-ast/control';
import type { MongoMigrationRunnerErrorCode } from '../mongo-target-errors';
import { commandsRunBy, deletesFrom } from './mongo-pending-removals';
import { EXTENSION_MIGRATION_TEXT, joinedList, quotedList } from './mongo-plan-text';
import { migrationNameOf, type PlannedMigration } from './mongo-planned-migrations';
import type { CopyBehind, DroppedCopy, RepeatedCopy, Resume } from './mongo-resume';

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

/** The way on for a collection that somebody replaced on purpose: the statement takes it out of the record, so that the run uses the one of that name as it is. */
function acceptText(space: string, name: string): string {
  return `If you replaced ${name} on purpose, and it holds what the finished operations had made of it, make a backup, tell the command so in mongosh with db.prisma_signatures.updateOne({ _id: ${JSON.stringify(space)} }, { $pull: { "unfinishedMigration.collections": { name: ${JSON.stringify(name)} } } }), and run it again.`;
}

/** The way on for a copy that somebody dropped by hand: the statement takes the copy out of the record, so that the run makes it again. */
function copyAgainText(space: string, { name, copy, source }: DroppedCopy): string {
  return `If you dropped ${name}, and ${source} still holds every document, let the command make it again: tell it so in mongosh with db.prisma_signatures.updateOne({ _id: ${JSON.stringify(space)} }, { $pull: { "unfinishedMigration.operations": { hash: ${JSON.stringify(copy.hash)} }, "unfinishedMigration.collections": { name: ${JSON.stringify(name)} } } }), and run it again.`;
}

function fromTheStartText(space: string): string {
  return `If you restored the whole database, with every collection, to what it was before the migration first ran, the migration has to run from its start. In any other case that can delete documents, because the finished drops and copies run again. So only after such a restore, remove the record of the unfinished migration in mongosh with ${removeRecordStatement(space)}, and run the command again.`;
}

function changeText(space: string, change: string): string {
  return space === APP_SPACE_ID
    ? `${change} in its migration.ts, run that file with node, and run the command again.`
    : `${EXTENSION_MIGRATION_TEXT}. Go back to the version of the extension that began this migration, or install one whose migration fits.`;
}

/** The run that stops, as far as its messages name it. */
export interface RefusedRun {
  readonly space: string;
  readonly operations: readonly AnyMongoMigrationOperation[];
  readonly migrations: readonly PlannedMigration[];
}

/** An operation of the plan by its id, with its migration when that isn't the one that stopped. */
function planned({ operations, migrations }: RefusedRun, index: number): string {
  const id = operations[index]?.id ?? '';
  const position = migrations.findIndex(({ start, end }) => start <= index && index < end);
  const name = migrationNameOf(migrations[position]);
  return position <= 0 || name === undefined ? id : `${id} of migration ${JSON.stringify(name)}`;
}

/** What the user has to repeat for a document they copy by hand. */
function changesText(changedBy: readonly FinishedOperation[]): string {
  if (changedBy.length === 0) return '';
  const names = joinedList(changedBy.map(named));
  return changedBy.length === 1
    ? ` Operation ${names} has changed the copied documents since: make its change to each document you copy.`
    : ` Operations ${names} have changed the copied documents since: make their changes to each document you copy.`;
}

/** How to do by hand what the pending operation would do to the source, so that the next run finds nothing left of it. An update comes last, and only once: some changes, such as a `$mul`, are wrong the second time, and without a filter for what is left the next run could not see that it was made. */
function removeByHandText(run: RefusedRun, { source, removal }: CopyBehind): string {
  const operation = planned(run, removal.index);
  const again = 'Then run the command again: it goes on when nothing is left to remove.';
  const inMigration = (change: string) =>
    run.space === APP_SPACE_ID
      ? `${change} in its migration.ts, and run that file with node`
      : `${change}, which needs a new version of the extension`;
  const keep = removal.keepsCollection
    ? ` Keep collection ${source} itself, and its name: the run still needs it.`
    : '';
  const moved = ` If it stops here again although nothing is left, ${inMigration(`move ${operation} before the other changes of ${source}`)}.`;
  switch (removal.kind) {
    case 'update':
      return `Then see that ${operation} selects only the documents it still has to change. If it has no such filter, ${inMigration('give it one')}. Only then make its change to ${source} by hand, once. If MongoDB refuses it with "Document failed validation", because the old validator is still in place, pass { bypassDocumentValidation: true } as the option of the update.${keep} ${again}${moved}`;
    case 'delete':
      return `Then delete from ${source} the documents that ${operation} would delete.${keep} ${again}${moved}`;
    case 'replace':
      return `Then delete every document of ${source}, which ${operation} would replace.${keep} ${again}${moved}`;
    case 'drop':
      return `${
        removal.keepsCollection
          ? `Then delete every document of ${source}, which ${operation} would drop.${keep}`
          : `Then drop ${source} yourself, as ${operation} would.`
      } ${again}${moved}`;
  }
}

function copyBehindWhy(run: RefusedRun, resume: CopyBehind): string {
  const { copy, source, heldBy = HOLDER, removal } = resume;
  const removes =
    removal.kind === 'update'
      ? `remove or overwrite values in ${source}`
      : `delete documents of ${source}`;
  return `Operation ${named(copy)} finished in an earlier run, which then stopped. ${planned(run, removal.index)} would ${removes}, and the application may have written there since. Stop the writes to ${source}, and make a backup. Compare ${source} with ${heldBy}, and bring ${heldBy} up to date by hand: what is missing there, newer in ${source}, or deleted from ${source} since. If ${copy.id} changes the documents on the way, as its pipeline in migration.ts shows, make the same change to each document you copy.${changesText(resume.changedBy)} If the copy is a summary, decide whether it has to be made again before the documents go. ${removeByHandText(run, resume)}`;
}

/** The collection a copy went into, when a later operation has dropped it. */
const HOLDER = 'the collection that holds the copy now';

function reasonOf(resume: ResumeRefusal, name: string, run: RefusedRun) {
  const { space } = run;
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
      const replaced = [
        ...resume.present.map((name) => acceptText(space, name)),
        ...resume.droppedCopies.map((dropped) => copyAgainText(space, dropped)),
        ...(resume.mayBeRestored ? [fromTheStartText(space)] : []),
      ].join(' ');
      const one = names.length === 1;
      return {
        summary: `${one ? 'collection' : 'collections'} ${joinedList(names)} ${one ? 'is' : 'are'} missing or ${one ? 'is not the one' : 'are not those'} that the finished operations left`,
        why: `Somebody renamed, dropped, replaced or restored ${one ? 'it' : 'them'} since an earlier run stopped, so the finished operations no longer describe the database. If ${one ? 'it was' : 'one was'} renamed, for example back to its old name, undo that rename and run the command again. ${replaced === '' ? '' : `${replaced} `}If none of these fits, change nothing, and compare the database with a backup.`,
        meta: { collections: names },
      };
    }
    case 'copyBehind': {
      const { copy, source, target, heldBy = target.collection, removal, changedBy } = resume;
      return {
        summary: `collection ${heldBy} may lack documents that were written to ${source} after it was copied`,
        why: copyBehindWhy(run, resume),
        meta: {
          operationId: copy.id,
          removingOperationId: run.operations[removal.index]?.id,
          changedByOperationIds: changedBy.map(({ id }) => id),
          collections: [source, heldBy],
        },
      };
    }
    case 'copyLeftUndone': {
      const { copy, sources, heldBy = HOLDER, changedBy } = resume;
      return {
        summary: `the check of operation ${named(copy)} finds documents left to copy, but the copy cannot run again`,
        why: `It finished in an earlier run, which then stopped. Run again, it could write old values over what has changed in ${heldBy} since. Stop the writes to ${joinedList(sources)}, make a backup, and copy the missing documents into ${heldBy} by hand. If ${copy.id} changes the documents on the way, as its pipeline in migration.ts shows, make the same change to each document you copy.${changesText(changedBy)} Then run the command again: it goes on when the check finds nothing.`,
        meta: {
          operationId: copy.id,
          changedByOperationIds: changedBy.map(({ id }) => id),
          collections: [...sources, heldBy],
        },
      };
    }
  }
}

/** The failure of a run that can't go on where an earlier one stopped. It has changed nothing. */
export function resumeRefusal(
  resume: ResumeRefusal,
  { migration }: Pick<UnfinishedMigration, 'migration'>,
  run: RefusedRun,
): Refusal {
  const { space } = run;
  const name = migrationNameOf(run.migrations[0]) ?? '';
  const { summary, why, meta } = reasonOf(resume, name, run);
  const other =
    migration.name === name
      ? ''
      : ` The earlier run applied it from migration ${quotedList([migration.name])}.`;
  return migrationRunnerFailure('MIGRATION.PRECHECK_FAILED', `Nothing was changed: ${summary}`, {
    why: `${why}${other}`,
    meta: { reason: resume.kind, spaceId: space, ...meta },
  });
}

/** What to say at a stop about the finished copies that the next run makes again: their targets get the values of their sources, so a change made there is lost. */
export function repeatedCopiesText(
  run: RefusedRun,
  copies: readonly RepeatedCopy[],
): string | undefined {
  if (copies.length === 0) return undefined;
  return copies
    .map(
      ({ copy, source, target, removal }) =>
        `But the next run makes ${copy.id} again, because ${planned(run, removal.index)} has not run yet, and it writes the values of ${source} over those in ${target}. So change these documents in ${source}, not in ${target}.`,
    )
    .join(' ');
}

/** What to say at a stop about the collections that an operation still to come drops or deletes from: what the application writes there meanwhile can go with it. */
export function removalsToComeText(
  run: RefusedRun,
  from: number,
  alreadySaid: ReadonlySet<string>,
): string | undefined {
  /** The collections as they are named now, by the names they have by then. */
  const origins = new Map<string, string | undefined>();
  const originOf = (name: string) => (origins.has(name) ? origins.get(name) : name);
  const texts = new Map<string, string>();
  for (const [index, operation] of run.operations.entries()) {
    if (index < from) continue;
    for (const command of commandsRunBy(operation)) {
      if (command instanceof RenameCollectionCommand) {
        origins.set(command.to, originOf(command.collection));
        origins.set(command.collection, undefined);
        continue;
      }
      if (command instanceof CreateCollectionCommand) origins.set(command.collection, undefined);
      const drops = command instanceof DropCollectionCommand;
      const name = drops ? command.collection : deletesFrom(command);
      const origin = name === undefined ? undefined : originOf(name);
      if (origin !== undefined && !alreadySaid.has(origin) && !texts.has(origin)) {
        texts.set(
          origin,
          `Operation ${planned(run, index)} is still to ${drops ? 'drop' : 'delete documents from'} collection ${origin}. What the application writes there from now on can be lost with it, so stop these writes first.`,
        );
      }
    }
  }
  return texts.size === 0 ? undefined : [...texts.values()].join(' ');
}
