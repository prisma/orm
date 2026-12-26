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
  isMongoDmlOperation,
  RenameCollectionCommand,
} from '@internal/mongo-query-ast/control';
import type { MongoMigrationRunnerErrorCode } from '../mongo-target-errors';
import { commandsRunBy, deletesFrom } from './mongo-pending-removals';
import { EXTENSION_MIGRATION_TEXT, joinedList, quotedList } from './mongo-plan-text';
import { migrationNameOf, type PlannedMigration } from './mongo-planned-migrations';
import type {
  CopyBehind,
  DroppedCopy,
  HeldCopy,
  OperationToRecord,
  RepeatedCopy,
  Resume,
} from './mongo-resume';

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

type RecordedRun = RefusedRun & { readonly record: UnfinishedMigration };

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

/** The statement that adds operations made by hand to the finished ones of the record. It asks for the run and for how many have finished, so it changes nothing when the record has moved on, or when it has run already. */
function recordStatements(
  { space, record }: RecordedRun,
  toRecord: readonly OperationToRecord[],
): string {
  return toRecord
    .map(({ operation, place }, added) => {
      const filter = `{ _id: ${JSON.stringify(space)}, "unfinishedMigration.run": ${JSON.stringify(record.run)}, "unfinishedMigration.operations": { $size: ${record.operations.length + added} } }`;
      return `db.prisma_signatures.updateOne(${filter}, { $push: { "unfinishedMigration.operations": { $each: [${JSON.stringify(operation)}], $position: ${place} } } })`;
    })
    .join('; ');
}

/** What to do by hand before the removal: what the run would have done to the source first. */
function makeBeforeText(run: RefusedRun, { removal: { before } }: CopyBehind): string {
  if (before.length === 0) return '';
  const names = joinedList(before.map((index) => planned(run, index)));
  return before.length === 1
    ? ` Operation ${names} has not run yet, or has to run again, and comes first. So make by hand what it would do, only once, as its command in migration.ts shows.`
    : ` Operations ${names} have not run yet, or have to run again, and come first. So make by hand what they would do, in this order and each only once, as their commands in migration.ts show.`;
}

/** How to do by hand what the pending operation would do to the source. An update leaves nothing in the documents that shows it, and some, such as a `$mul`, are wrong the second time. So the record has to say that it was made. */
function removeByHandText(run: RecordedRun, resume: CopyBehind): string {
  const { source, removal, toRecord } = resume;
  const operation = planned(run, removal.index);
  const keep =
    removal.keepsCollection && removal.kind !== 'update'
      ? ` Keep collection ${source} itself, and its name: the run still needs it.`
      : '';
  const one = toRecord.length === 1;
  const recorded =
    toRecord.length === 0
      ? ''
      : ` Right after that, tell the command which of these it must not make again (${joinedList(toRecord.map(({ operation: { id } }) => id))}), in mongosh with ${recordStatements(run, toRecord)}. ${one ? 'It has' : 'Each has'} to answer modifiedCount: 1. If you have made the changes already, and this message comes again, do not make them again: run only the ${one ? 'statement' : 'statements'}.`;
  const again = ` Then run the command again${toRecord.length === 0 ? ': it goes on when nothing is left to remove' : ''}.`;
  return `${makeBeforeText(run, resume)} ${byHand()}${keep}${recorded}${again}`;

  function byHand(): string {
    switch (removal.kind) {
      case 'update':
        return `Then make the change of ${operation} to ${source} by hand, only once. If MongoDB refuses it with "Document failed validation", because the old validator is still in place, pass { bypassDocumentValidation: true } as the option of the update.`;
      case 'delete':
        return `Then delete from ${source} the documents that ${operation} would delete.`;
      case 'replace':
        return `Then delete every document of ${source}, which ${operation} would replace.`;
      case 'drop':
        return removal.keepsCollection
          ? `Then delete every document of ${source}, which ${operation} would drop.`
          : `Then drop ${source} yourself, as ${operation} would.`;
    }
  }
}

/** How to bring one finished copy of `source` up to date. */
function bringUpToDateText({ copy, heldBy = HOLDER, changedBy }: HeldCopy, source: string): string {
  return `Compare ${source} with ${heldBy}, which ${copy.id} filled, and copy by hand what is missing there or newer in ${source}. If ${copy.id} changes the documents on the way, as its pipeline in migration.ts shows, make the same change to each document you copy.${changesText(changedBy)}`;
}

/** How to go on when a later migration has the removal: the one that stopped finishes alone, and then the later one runs once, as it is written. */
function finishAloneText(run: RecordedRun, { source, removal }: CopyBehind): string {
  const [stopped] = run.migrations;
  const later = planned(run, removal.index);
  const keepStopped = `Start the writes to ${source} again only when that has succeeded, because no run looks at the copy again once its migration is recorded.`;
  if (run.space !== APP_SPACE_ID) {
    return ` ${later} has no check that could show that its change was made by hand, so do not make it by hand. Install the version of the extension whose last migration is ${JSON.stringify(run.record.migration.name)}, and run the command: it finishes that migration alone. If its author published no such version, only the author can help: ask for one. Then install the present version, and run the command again. ${keepStopped}`;
  }
  const { from, to, name } = run.record.migration;
  const invariants = run.operations
    .slice(stopped?.start, stopped?.end)
    .flatMap((operation) => (isMongoDmlOperation(operation) ? (operation.invariantId ?? []) : []));
  const alone =
    from === to
      ? `migration ref set unfinished ${name}, then migration ref invariant add unfinished ${invariants.join(' ')}, then db migrate --to unfinished`
      : `db migrate --to ${name}`;
  return ` Leave ${source} itself as it is, and do not do by hand what ${later} would do. Finish the migration that stopped alone first: run ${alone}, with the same --db and --config as before. It runs no later migration. Then run the command that stopped again, which runs the later one. ${keepStopped}`;
}

function copyBehindWhy(run: RecordedRun, resume: CopyBehind): string {
  const { copy, source, removal, otherCopies } = resume;
  const removes =
    removal.kind === 'update'
      ? `remove or overwrite values in ${source}`
      : `delete documents of ${source}`;
  const copies = [resume, ...otherCopies].map((each) => bringUpToDateText(each, source)).join(' ');
  const { inLaterMigration: later } = resume;
  const goOn =
    later !== undefined && (run.space === APP_SPACE_ID || !later.shown)
      ? finishAloneText(run, resume)
      : removeByHandText(run, resume);
  return `Operation ${named(copy)} finished in an earlier run, which then stopped. ${planned(run, removal.index)} would ${removes}, and the application may have written there since. Stop the writes to ${source}, and make a backup. Fix what stopped that run. ${copies} Do not delete a document from a copy because ${source} lacks it: a finished operation, or you at an earlier stop, may have deleted it there. Delete only what you know the application has deleted from ${source} since the stop. If a copy is a summary, decide whether it has to be made again before the documents go.${goOn}`;
}

/** The collection a copy went into, when a later operation has dropped it. */
const HOLDER = 'the collection that holds the copy now';

function reasonOf(resume: ResumeRefusal, name: string, run: RecordedRun) {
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
        why: `Somebody renamed, dropped, replaced or restored ${one ? 'it' : 'them'} since an earlier run stopped, so the finished operations no longer describe the database. If ${one ? 'it was' : 'one was'} renamed, for example back to its old name, undo that rename and run the command again. ${replaced === '' ? 'If that does not fit,' : `${replaced} If none of these fits,`} change nothing, and compare the database with a backup.`,
        meta: { collections: names },
      };
    }
    case 'copyBehind': {
      const { copy, source, target, removal, changedBy, otherCopies } = resume;
      const { heldBy = target.collection } = resume;
      return {
        summary: `collection ${heldBy} may lack documents that were written to ${source} after it was copied`,
        why: copyBehindWhy(run, resume),
        meta: {
          operationId: copy.id,
          removingOperationId: run.operations[removal.index]?.id,
          changedByOperationIds: changedBy.map(({ id }) => id),
          collections: [
            ...new Set([source, heldBy, ...otherCopies.flatMap((each) => each.heldBy ?? [])]),
          ],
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
  record: UnfinishedMigration,
  run: RefusedRun,
): Refusal {
  const { space } = run;
  const name = migrationNameOf(run.migrations[0]) ?? '';
  const { summary, why, meta } = reasonOf(resume, name, { ...run, record });
  const other =
    record.migration.name === name
      ? ''
      : ` The earlier run applied it from migration ${quotedList([record.migration.name])}.`;
  return migrationRunnerFailure('MIGRATION.PRECHECK_FAILED', `Nothing was changed: ${summary}`, {
    why: `${why}${other}`,
    meta: { reason: resume.kind, spaceId: space, ...meta },
  });
}

/** What to say at a stop about the finished copies that the next run makes again: their targets get the values of their sources, but lose nothing that the sources lack. */
export function repeatedCopiesText(
  run: RefusedRun,
  copies: readonly RepeatedCopy[],
): string | undefined {
  if (copies.length === 0) return undefined;
  return copies
    .map(
      ({ copy, source, target, removal }) =>
        `But the next run makes ${copy.id} again, because ${planned(run, removal.index)} has not run yet, and it writes the values of ${source} over those in ${target}. So make every change to these documents in both collections: one made only in ${target} is overwritten, and one made only in ${source} does not delete a document or a value from ${target}.`,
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
          `Operation ${planned(run, index)} is still to ${drops ? 'drop' : 'delete documents from'} collection ${origin}. Stop the writes to it first: what the application has written there since it was copied, and what it writes from now on, can be lost with it. If an earlier migration copied ${origin}, compare ${origin} with its copy before the next run, and copy what is missing or newer, because no run looks at that copy again.`,
        );
      }
    }
  }
  return texts.size === 0 ? undefined : [...texts.values()].join(' ');
}
