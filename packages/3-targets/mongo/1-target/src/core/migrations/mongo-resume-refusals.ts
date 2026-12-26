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
import { writesDocumentsOf } from './mongo-copy-target';
import { commandsRunBy, deletesFrom } from './mongo-pending-removals';
import {
  choicesText,
  codeLine,
  EXTENSION_MIGRATION_TEXT,
  joinedList,
  quotedList,
  type Step,
  stepsText,
} from './mongo-plan-text';
import { migrationNameOf, type PlannedMigration } from './mongo-planned-migrations';
import type { CopyBehind, DroppedCopy, HeldCopy, OperationToRecord, Resume } from './mongo-resume';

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
  return `You replaced ${name} on purpose, and it holds what the finished operations had made of it: make a backup, run this in mongosh, and run the command again.${codeLine(`db.prisma_signatures.updateOne({ _id: ${JSON.stringify(space)} }, { $pull: { "unfinishedMigration.collections": { name: ${JSON.stringify(name)} } } })`)}`;
}

/** The way on for a copy that somebody dropped by hand: the statement takes the copy out of the record, so that the run makes it again. */
function copyAgainText(space: string, { name, copy, source }: DroppedCopy): string {
  return `You dropped ${name}, and ${source} still holds every document: run this in mongosh, and run the command again, which makes the copy again.${codeLine(`db.prisma_signatures.updateOne({ _id: ${JSON.stringify(space)} }, { $pull: { "unfinishedMigration.operations": { hash: ${JSON.stringify(copy.hash)} }, "unfinishedMigration.collections": { name: ${JSON.stringify(name)} } } })`)}`;
}

function fromTheStartText(space: string): string {
  return `You restored the whole database, with every collection, to what it was before the migration first ran: run this in mongosh, and run the command again, which starts the migration from its first operation. In any other case that can delete documents.${codeLine(removeRecordStatement(space))}`;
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

/** An operation of the plan with its place in migration.ts, for a change that the user makes by hand. */
function inMigrationTs(run: RefusedRun, index: number): string {
  const { start = 0, end = 0 } =
    run.migrations.find((migration) => migration.start <= index && index < migration.end) ?? {};
  return `${planned(run, index)} (operation ${index - start + 1} of ${end - start} in migration.ts)`;
}

/** What the user has to repeat for a document they copy by hand. */
function changesText(changedBy: readonly FinishedOperation[]): string {
  return changedBy.length === 0
    ? ''
    : ` Then do to the documents you copied, and only to these, what ${joinedList(changedBy.map(({ id }) => id))} did to the copy, ${changedBy.length === 1 ? '' : 'in this order and '}with the same filter.`;
}

/** The statement that adds operations made by hand to the finished ones of the record. It asks for the run and for how many have finished, so it changes nothing when the record has moved on, or when it has run already. */
function recordStatements(
  { space, record }: Pick<RecordedRun, 'space' | 'record'>,
  toRecord: readonly OperationToRecord[],
  recordedBefore = 0,
): readonly string[] {
  return toRecord.map(({ operation, place }, added) => {
    const filter = `{ _id: ${JSON.stringify(space)}, "unfinishedMigration.run": ${JSON.stringify(record.run)}, "unfinishedMigration.operations": { $size: ${record.operations.length + recordedBefore + added} } }`;
    return `db.prisma_signatures.updateOne(${filter}, { $push: { "unfinishedMigration.operations": { $each: [${JSON.stringify(operation)}], $position: ${place} } } })`;
  });
}

/** What to do by hand before the removal: what the run would have done to the source first. The record has to say so before the removal is made, or a run that goes on after it would make these again, from a source that has nothing left. */
function makeBeforeSteps(run: RecordedRun, resume: CopyBehind): readonly Step[] {
  const {
    source,
    removal: { before, laterNames },
    toRecord,
  } = resume;
  if (before.length === 0) return [];
  const now =
    laterNames.length === 0
      ? ''
      : ` In migration.ts ${before.length === 1 ? 'it names' : 'they name'} the collection ${joinedList(laterNames)}, which is still called ${source}: use that name.`;
  const made = toRecord.filter(({ isRemoval }) => !isRemoval);
  const halfMade = before.some((index) => mayBeHalfMade(run, resume, index));
  return [
    `Make by hand, only once${before.length === 1 ? '' : ' and in this order'}, what ${joinedList(before.map((index) => inMigrationTs(run, index)))} would do.${now}${halfMade ? HALF_MADE : ''}`,
    ...(made.length === 0 ? [] : [tellText(recordStatements(run, made))]),
  ];
}

const HALF_MADE =
  ' The earlier run may have made it for some documents already: leave those as they are.';

/** Whether the earlier run may have changed a part of the documents with the operation at `index` of the plan. */
function mayBeHalfMade(
  run: RefusedRun,
  { mayBeHalfMade: half }: CopyBehind,
  index: number,
): boolean {
  const id = run.operations[index]?.id;
  return half.some((each) => each.id === id);
}

function tellText(statements: readonly string[]): Step {
  const one = statements.length === 1;
  return (previous) =>
    `Only after step ${previous}, tell the command that this is done, in mongosh. ${one ? 'The statement has' : 'Each statement has'} to answer modifiedCount: 1. If this message comes again before you have run ${one ? 'it' : 'them'}, do not repeat step ${previous}.${statements.map(codeLine).join('')}`;
}

/** How to do by hand what the pending operation would do to the source. An update leaves nothing in the documents that shows it, and some, such as a `$mul`, are wrong the second time. So the record has to say that it was made. */
function removeByHandSteps(run: RecordedRun, resume: CopyBehind): readonly Step[] {
  const { source, removal, toRecord } = resume;
  const operation = inMigrationTs(run, removal.index);
  const keep =
    removal.keepsCollection && removal.kind !== 'update'
      ? ' Keep the empty collection: the run still needs it.'
      : '';
  const own = toRecord.filter(({ isRemoval }) => isRemoval);
  return [
    ...makeBeforeSteps(run, resume),
    `${byHand()}${keep}`,
    ...(own.length === 0
      ? []
      : [tellText(recordStatements(run, own, toRecord.length - own.length))]),
    'Run the command again.',
  ];

  function byHand(): string {
    switch (removal.kind) {
      case 'update':
        return `Make by hand, only once, the change of ${operation} to ${source}. If MongoDB answers "Document failed validation", pass { bypassDocumentValidation: true } as its option.${mayBeHalfMade(run, resume, removal.index) ? HALF_MADE : ''}`;
      case 'delete':
        return `Delete from ${source} the documents that ${operation} would delete.`;
      case 'replace':
        return `Delete every document of ${source}, which ${operation} would replace.`;
      case 'drop':
        return removal.keepsCollection
          ? `Delete every document of ${source}, which ${operation} would drop.`
          : `Drop ${source}, as ${operation} would.`;
    }
  }
}

/** What the user must not take for newer values. */
function sourceChangesText(changedBy: readonly FinishedOperation[], source: string): string {
  return changedBy.length === 0
    ? ''
    : ` What ${joinedList(changedBy.map(({ id }) => id))} ${changedBy.length === 1 ? 'has' : 'have'} changed in ${source} since is not newer: leave the old values in the copy.`;
}

/** How to bring one finished copy of `source` up to date. */
function bringUpToDateText(
  { copy, heldBy = HOLDER, changedBy, sourceChangedBy }: HeldCopy,
  source: string,
): string {
  return `Compare ${source} with ${heldBy}, and copy what is missing there or newer in ${source}, but only what the pipeline of ${copy.id} in migration.ts selects, with the change that it makes.${changesText(changedBy)}${sourceChangesText(sourceChangedBy, source)}`;
}

const deleteOnlyKnown = (source: string) =>
  `Delete nothing from the copy because ${source} lacks it, unless you know that the application has deleted it since the stop.`;

/** The commands that finish one migration of the application alone. One that ends at the contract it starts from can only be named by a ref that requires its invariants. */
function finishAloneCommands(
  { from, to, name }: UnfinishedMigration['migration'],
  invariants: string,
): readonly string[] {
  return from === to
    ? [
        `prisma migration ref set unfinished ${name}`,
        `prisma migration ref invariant add unfinished ${invariants}`,
        'prisma db migrate --to unfinished',
        'prisma migration ref delete unfinished',
      ]
    : [`prisma db migrate --to ${name}`];
}

/** How to go on when a later migration has the removal: the one that stopped finishes alone, and then the later one runs once, as it is written. */
function finishAloneSteps(run: RecordedRun, { source, removal }: CopyBehind): readonly string[] {
  const [stopped] = run.migrations;
  const later = planned(run, removal.index);
  const startAgain = `Only when that has succeeded, start the writes to ${source} again.`;
  if (run.space !== APP_SPACE_ID) {
    return [
      `Do not make the change of ${later} by hand. Install the version of the extension whose last migration is ${JSON.stringify(run.record.migration.name)}, and run the command. If its author published none, ask the author for one.`,
      'Install the present version again, and run the command.',
      startAgain,
    ];
  }
  const invariants = run.operations
    .slice(stopped?.start, stopped?.end)
    .flatMap((operation) => (isMongoDmlOperation(operation) ? (operation.invariantId ?? []) : []))
    .join(' ');
  return [
    `Do not do by hand what ${later} would do. Finish the migration that stopped alone, with the --db that you gave db migrate before:${finishAloneCommands(run.record.migration, invariants).map(codeLine).join('')}`,
    `Run the command that stopped again, which runs ${later}.`,
    startAgain,
  ];
}

/** What to say first to a user who made a change by hand and ran the command before the statement: compared again, what they changed would look newer than the copy. */
function alreadyMadeText({ toRecord }: CopyBehind, steps: readonly Step[]): string {
  // Another way on, such as finishing the migration alone, has no statement, and no comparison to skip.
  const statements = steps.flatMap((step, index) => (typeof step === 'string' ? [] : [index + 1]));
  const groups = [
    toRecord.filter(({ isRemoval }) => !isRemoval),
    toRecord.filter(({ isRemoval }) => isRemoval),
  ].filter((group) => group.length > 0);
  if (statements.length === 0) return '';
  return groups
    .map(
      (group, index) =>
        `If you have already made by hand what ${joinedList(group.map(({ operation: { id } }) => id))} would do, skip the comparison, and go on at step ${statements[index]}. `,
    )
    .join('');
}

function copyBehindWhy(run: RecordedRun, resume: CopyBehind): string {
  const {
    copy,
    source,
    removal,
    otherCopies,
    mayBeHalfMade: half,
    inLaterMigration: later,
  } = resume;
  const removes =
    removal.kind === 'update' ? `overwrite values in ${source}` : `delete documents of ${source}`;
  const steps: readonly Step[] = [
    `Stop the writes to ${source}, and make a backup.`,
    `Fix what stopped that run. If that changes documents, change them in ${source} and in its ${otherCopies.length === 0 ? 'copy' : 'copies'}.`,
    ...[resume, ...otherCopies].map(
      (each) =>
        `${bringUpToDateText(each, source)}${half.length === 0 ? '' : ` ${joinedList(half.map(({ id }) => id))} may have changed a part of ${source} before the stop, which is not newer either.`} ${deleteOnlyKnown(source)}`,
    ),
    ...(later !== undefined && (run.space === APP_SPACE_ID || !later.shown)
      ? finishAloneSteps(run, resume)
      : removeByHandSteps(run, resume)),
  ];
  return `${alreadyMadeText(resume, steps)}An earlier run finished ${named(copy)}, and then stopped. The application may have written to ${source} since, and ${planned(run, removal.index)} would ${removes}.${stepsText(steps)}`;
}

/** The first choice at a pending `$out` that finds its source empty, while the record of its migration exists: the user has made it by hand and not said so. */
export function copyMadeByHandText(
  space: string,
  record: UnfinishedMigration,
  made: OperationToRecord,
): string {
  return `If you have made the copy of ${made.operation.id} by hand, tell the command so, in mongosh, and run it again. The statement has to answer modifiedCount: 1.${recordStatements({ space, record }, [made]).map(codeLine).join('')}\n\nOtherwise:`;
}

/** The collection a copy went into, when a later operation has dropped it. */
const HOLDER = 'the collection that holds the copy now';

/** The way on when the migration that stopped can never finish, and the one that this run begins with was made to go past it. */
function goPastText({ space, record }: RecordedRun, first: string): string {
  const { name } = record.migration;
  const finished = joinedList(record.operations.map(({ id }) => id));
  const [old, next] =
    name === first
      ? ['the migration as it was', 'its new form']
      : [JSON.stringify(name), JSON.stringify(first)];
  return `Only if ${old} stops at the same operation every time, and ${next} was made to go past it: put the operations that have finished (${finished}) at the start of ${next}, unchanged and in the same order. Do not remove the record. If ${old} stopped at an operation that changes documents, and not at one such as a create or an index, that operation may have changed a part of them already. Whether or not ${next} makes the same change, stop the writes of the application, and deal with those documents first, as step 2 under "When the migration can never finish" in the error reference for MIGRATION.UNFINISHED says for the interrupted operation. Leave the changes of the finished operations as they are: one without a check is not made again. Then run this command again, which goes on after the finished ones.\n\nOnly if ${next} cannot keep them:${stepsText(
    [
      'Stop the writes of the application, and make a backup.',
      `Before you remove the record, follow the same section for each of these operations. If you cannot make sure that no change is made twice or left wrong, stop here, and do not run ${next}.`,
      `Only then remove the record, in mongosh:${codeLine(removeRecordStatement(space))}`,
      'Run this command again.',
    ],
  )}`;
}

function reasonOf(resume: ResumeRefusal, name: string, run: RecordedRun) {
  const { space } = run;
  switch (resume.kind) {
    case 'operationGone':
      return {
        summary: `operation ${named(resume.operation)} has finished, but migration ${JSON.stringify(name)} no longer has it in its place`,
        why: `An earlier run finished it and then stopped, so the database has already changed. ${changeText(space, 'Put the operation back, with the same commands and in the same order among the finished ones,')}${space === APP_SPACE_ID ? ' If you have not changed the operation, running migration.ts again with another release may have written it in another form: restore ops.json and migration.json of this migration from version control.' : ''} You can change the operations that have not run, and those whose check shows what is left to do.\n\n${goPastText(run, name)}`,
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
      const choices = [
        `Somebody renamed ${names.length === 1 ? 'it' : 'one'}, for example back to its old name: undo that rename, and run the command again.`,
        ...resume.present.map((name) => acceptText(space, name)),
        ...resume.droppedCopies.map((dropped) => copyAgainText(space, dropped)),
        ...(resume.mayBeRestored ? [fromTheStartText(space)] : []),
        'None of these: change nothing, and compare the database with a backup.',
      ];
      const one = names.length === 1;
      return {
        summary: `${one ? 'collection' : 'collections'} ${joinedList(names)} ${one ? 'is' : 'are'} missing or ${one ? 'is not the one' : 'are not those'} that the finished operations left`,
        why: `The finished operations no longer describe the database. See which of these has happened since an earlier run stopped:${choicesText(choices)}`,
        meta: { collections: names },
      };
    }
    case 'copyBehind': {
      const { copy, source, target, removal, changedBy, otherCopies } = resume;
      const { heldBy = target.collection } = resume;
      const holders = [...new Set([heldBy, ...otherCopies.flatMap((each) => each.heldBy ?? [])])];
      return {
        summary: `${holders.length === 1 ? 'collection' : 'collections'} ${joinedList(holders)} may lack documents that were written to ${source} after it was copied`,
        why: copyBehindWhy(run, resume),
        meta: {
          operationId: copy.id,
          removingOperationId: run.operations[removal.index]?.id,
          changedByOperationIds: changedBy.map(({ id }) => id),
          collections: [...new Set([source, ...holders])],
        },
      };
    }
    case 'copyLeftUndone': {
      const { copy, sources, heldBy = HOLDER, changedBy, sourceChangedBy } = resume;
      return {
        summary: `the check of operation ${named(copy)} finds documents left to copy, but the copy cannot run again`,
        why: `It finished in an earlier run, which then stopped. Made again, it could write old values over what has changed in ${heldBy} since.${stepsText([`Stop the writes to ${joinedList(sources)}, and make a backup.`, `Copy the missing documents into ${heldBy}, but only those that the pipeline of ${copy.id} in migration.ts selects, with the change that it makes.${changesText(changedBy)}${sourceChangesText(sourceChangedBy, joinedList(sources))}`, 'Run the command again.'])}`,
        meta: {
          operationId: copy.id,
          changedByOperationIds: changedBy.map(({ id }) => id),
          collections: [...sources, heldBy],
        },
      };
    }
  }
}

/** The finished copies of a record whose source is still there, with the name that each copy has now. The record alone tells, because the plan at hand doesn't have the migration. */
function copiesOfRecord({ operations }: UnfinishedMigration): readonly {
  readonly id: string;
  readonly source: string;
  readonly heldBy: string;
  readonly changedBy: readonly FinishedOperation[];
}[] {
  return operations.flatMap(({ id, commands }, position) =>
    commands.flatMap(({ collection: source, copiesInto }) => {
      if (source === undefined || copiesInto === undefined || source === copiesInto.collection) {
        return [];
      }
      let sourceIsLeft = true;
      let heldBy: string | undefined = copiesInto.collection;
      const changedBy: FinishedOperation[] = [];
      for (const each of operations.slice(position + 1)) {
        for (const later of each.commands) {
          const ends = later.kind === 'dropCollection' || later.kind === 'renameCollection';
          if (ends && later.collection === source) sourceIsLeft = false;
          if (ends && later.collection === heldBy) heldBy = later.to;
          else if (
            heldBy !== undefined &&
            later.copiesInto === undefined &&
            !changedBy.includes(each) &&
            writesDocumentsOf(later, heldBy, undefined)
          ) {
            changedBy.push(each);
          }
        }
      }
      return sourceIsLeft && heldBy !== undefined ? [{ id, source, heldBy, changedBy }] : [];
    }),
  );
}

/** The reason when the run doesn't begin with the migration that stopped, as after a `db migrate --to` whose target the next command leaves out. A migration that was planned again under another name has the same operations and doesn't get here. A later migration may remove what was copied, and no run looks at a copy again once its migration is recorded, so the comparison comes first. */
function otherMigrationFirst(run: RecordedRun, first: string) {
  const { record } = run;
  const { from, to, name } = record.migration;
  const copies = copiesOfRecord(record);
  const sources = joinedList([...new Set(copies.map(({ source }) => source))]);
  return {
    summary: `migration ${JSON.stringify(name)} is unfinished, but this run begins with ${JSON.stringify(first)}`,
    why: `An earlier run stopped in ${JSON.stringify(name)}, probably a db migrate with another --to. Do not change ${first}.${stepsText(
      [
        `If the directory ${name} is gone, restore it from version control.`,
        ...(copies.length === 0
          ? []
          : [
              `Stop the writes to ${sources}, and make a backup.`,
              ...copies.map(
                ({ id, source, heldBy, changedBy }) =>
                  `Compare ${source} with ${heldBy}, and copy what is missing there or newer in ${source}, but only what the pipeline of ${id} in the migration.ts of ${name} selects, with the change that it makes.${changesText(changedBy)} What the migration itself has changed in ${source} since is not newer. ${deleteOnlyKnown(source)}`,
              ),
            ]),
        `Run the db migrate that stopped again, with the same --to, and follow what it says. Only if you no longer have that --to, for example because its ref is gone, finish the migration with ${from === to ? 'these commands' : 'this command'} and the same --db:${finishAloneCommands(record.migration, '<each invariantId in its migration.ts>').map(codeLine).join('')}`,
        'Run this command again.',
        ...(copies.length === 0
          ? []
          : [`Only when that has succeeded, start the writes to ${sources} again.`]),
      ],
    )}${goPastText(run, first)}`,
    meta: {},
  };
}

/** The failure of a run that can't go on where an earlier one stopped. It has changed nothing. */
export function resumeRefusal(
  resume: ResumeRefusal,
  record: UnfinishedMigration,
  run: RefusedRun,
): Refusal {
  const { space } = run;
  const name = migrationNameOf(run.migrations[0]) ?? '';
  const otherFirst =
    space === APP_SPACE_ID &&
    record.migration.name !== name &&
    (resume.kind === 'operationGone' || resume.kind === 'operationInserted');
  const { summary, why, meta } = otherFirst
    ? otherMigrationFirst({ ...run, record }, name)
    : reasonOf(resume, name, { ...run, record });
  const other =
    otherFirst || record.migration.name === name
      ? ''
      : ` The earlier run applied it from migration ${quotedList([record.migration.name])}.`;
  return migrationRunnerFailure('MIGRATION.PRECHECK_FAILED', `Nothing was changed: ${summary}`, {
    why: `${why}${other}`,
    meta: { reason: resume.kind, spaceId: space, ...meta },
  });
}

/** What to say at a stop about the finished copies whose source the user still has to compare them with, or that the next run makes again. */
export function repairStep(source: string, copies: readonly string[]): string {
  return `Make every repair of a document in ${source} and in ${joinedList(copies)}. Made in only one of them, it does not last.`;
}

/** What to say at a stop about the collections that an operation still to come drops or deletes from: what the application writes there meanwhile can go with it. */
export function removalsToComeText(
  run: RefusedRun,
  from: number,
  alreadySaid: ReadonlySet<string>,
): readonly string[] {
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
          `Stop the writes to ${origin}: ${planned(run, index)} is still to ${drops ? 'drop it' : 'delete documents from it'}. If an earlier migration copied ${origin}, compare it with the copy, and copy what is missing or newer: no run looks at that copy again.`,
        );
      }
    }
  }
  return [...texts.values()];
}
