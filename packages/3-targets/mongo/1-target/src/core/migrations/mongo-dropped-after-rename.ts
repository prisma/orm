import { APP_SPACE_ID, migrationRunnerFailure } from '@internal/framework-components/control';
import {
  type AnyMongoDdlCommand,
  type AnyMongoMigrationOperation,
  CreateCollectionCommand,
  CreateIndexCommand,
  DropCollectionCommand,
  isMongoDmlOperation,
  ListCollectionsCommand,
  ListIndexesCommand,
  type MongoInspectionCommandVisitor,
  RenameCollectionCommand,
} from '@internal/mongo-query-ast/control';
import type { MongoQueryPlan } from '@internal/mongo-query-ast/execution';
import type { NextAction } from '@internal/utils/structured-error';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import {
  adviceOfSteps,
  choice,
  EXTENSION_MIGRATION_TEXT,
  edit,
  goAroundLink,
  runMigrationTs,
  stopWrites,
} from '../mongo-target-errors';
import type { MongoMigrationRunnerFailure } from './mongo-apply-records';
import { copiesInto, copyTargetOfCommand } from './mongo-copy-target';
import { joinedList } from './mongo-plan-text';
import { migrationNameOf, type PlannedMigration } from './mongo-planned-migrations';

type Inspection = MongoInspectionCommandVisitor<Promise<Record<string, unknown>[]>>;

/** One command of the pending operations, in the order they run. `operation` is the index of its operation. */
interface Step {
  readonly operation: number;
  readonly command: AnyMongoDdlCommand | MongoQueryPlan;
}

interface Rename {
  readonly from: string;
  readonly to: string;
  readonly step: number;
  readonly operation: number;
}

/** A pending drop of a collection, and the renames an earlier run has probably made since: the first gives the dropped name to another collection, and each further one gives the name that the one before it freed to another. The last is bound to fail, because its source is missing. */
interface EndangeredDrop {
  readonly operation: number;
  readonly renames: readonly [Rename, ...Rename[]];
  readonly failing: Rename;
}

/** Whether `plan` can make the collection in `database`. Every write that can create a collection has to be listed here: one that is missing makes the check stop a healthy run. */
function planMayCreate(
  plan: MongoQueryPlan,
  collection: string,
  database: string | undefined,
): boolean {
  const { command } = plan;
  switch (command.kind) {
    case 'insertOne':
    case 'insertMany':
    case 'rawInsertOne':
    case 'rawInsertMany':
      return command.collection === collection;
    case 'updateOne':
    case 'updateMany':
    case 'findOneAndUpdate':
    case 'rawFindOneAndUpdate':
      return command.upsert && command.collection === collection;
    case 'rawAggregate':
    case 'aggregate':
      return copiesInto(copyTargetOfCommand(command), collection, database);
    case 'rawUpdateOne':
    case 'rawUpdateMany':
    case 'deleteOne':
    case 'deleteMany':
    case 'findOneAndDelete':
    case 'rawDeleteOne':
    case 'rawDeleteMany':
    case 'rawFindOneAndDelete':
      return false;
  }
}

/** The pending commands, and what they can make of the collections the database has. */
class PendingCollections {
  readonly #steps: readonly Step[];
  readonly #exists: (collection: string) => boolean;
  readonly #database: string | undefined;
  readonly #mayExist = new Map<string, boolean>();

  constructor(
    operations: readonly AnyMongoMigrationOperation[],
    exists: (collection: string) => boolean,
    database: string | undefined,
  ) {
    this.#steps = stepsOf(operations);
    this.#exists = exists;
    this.#database = database;
  }

  /** The last drop that would delete documents an earlier run renamed into place, of those `counts` accepts: its renames ran last, so the name holds what they brought. */
  endangeredDrop(counts: (drop: EndangeredDrop) => boolean): EndangeredDrop | undefined {
    return renamesOf(this.#steps)
      .flatMap((rename) => this.#dropBefore(rename) ?? [])
      .filter(counts)
      .at(-1);
  }

  #dropBefore(rename: Rename): EndangeredDrop | undefined {
    const drop = this.#steps
      .filter(
        ({ command }, step) =>
          step < rename.step &&
          command instanceof DropCollectionCommand &&
          command.collection === rename.to,
      )
      .at(-1);
    if (drop === undefined) return undefined;
    if (this.#mayBeMadeBetween(rename.to, this.#steps.indexOf(drop), rename.step)) return undefined;

    const renames: [Rename, ...Rename[]] = [rename];
    let last: Rename | undefined = rename;
    while (last !== undefined) {
      if (!this.#mayExistBefore(last.from, last.step)) {
        return { operation: drop.operation, renames, failing: last };
      }
      last = this.#renameToFreedName(last);
      if (last !== undefined) renames.push(last);
    }
    return undefined;
  }

  /** The later rename that takes the name `rename` frees, unless something else may make a collection of that name before it. */
  #renameToFreedName(rename: Rename): Rename | undefined {
    const next = renamesOf(this.#steps).find(
      ({ to, step }) => to === rename.from && step > rename.step,
    );
    return next === undefined || this.#mayBeMadeBetween(next.to, rename.step, next.step)
      ? undefined
      : next;
  }

  #mayExistBefore(collection: string, step: number): boolean {
    const key = `${step} ${collection}`;
    const known = this.#mayExist.get(key);
    if (known !== undefined) return known;
    const mayExist = this.#exists(collection) || this.#mayBeMadeBetween(collection, -1, step);
    this.#mayExist.set(key, mayExist);
    return mayExist;
  }

  #mayBeMadeBetween(collection: string, after: number, before: number): boolean {
    return this.#steps.some(
      (_, step) => step > after && step < before && this.#mayMake(step, collection),
    );
  }

  /** Whether the command can make a collection of that name. MongoDB also creates one for an index and for a document written to it. A rename makes one only when there can be a collection to rename. */
  #mayMake(step: number, collection: string): boolean {
    const command = this.#steps[step]?.command;
    if (command === undefined) return false;
    if ('command' in command) return planMayCreate(command, collection, this.#database);
    if (command instanceof RenameCollectionCommand) {
      return command.to === collection && this.#mayExistBefore(command.collection, step);
    }
    return (
      (command instanceof CreateCollectionCommand || command instanceof CreateIndexCommand) &&
      command.collection === collection
    );
  }
}

function stepsOf(operations: readonly AnyMongoMigrationOperation[]): readonly Step[] {
  return operations.flatMap((operation, index): readonly Step[] =>
    isMongoDmlOperation(operation)
      ? operation.run.map((command) => ({ operation: index, command }))
      : operation.execute.map(({ command }) => ({ operation: index, command })),
  );
}

function renamesOf(steps: readonly Step[]): readonly Rename[] {
  return steps.flatMap(({ operation, command }, step) =>
    command instanceof RenameCollectionCommand
      ? [{ from: command.collection, to: command.to, step, operation }]
      : [],
  );
}

/** Whether a pending rename takes a name that an earlier pending operation drops. Only then do the collections have to be listed. */
function renamesToDroppedName(operations: readonly AnyMongoMigrationOperation[]): boolean {
  const steps = stepsOf(operations);
  return renamesOf(steps).some(({ to, step }) =>
    steps
      .slice(0, step)
      .some(({ command }) => command instanceof DropCollectionCommand && command.collection === to),
  );
}

/** What the check reads of the database. */
export interface DatabaseReads {
  readonly inspection: Inspection;
  /** The number of documents in a collection, or `undefined` when it could not be read. */
  readonly countDocuments: (collection: string) => Promise<number | undefined>;
  /** The name of the database that `collection` is in, or `undefined` when it could not be read. */
  readonly databaseOf: (collection: string) => Promise<string | undefined>;
}

/** Whether a pending copy names the database it writes into. Only then does the check need the name of its own. */
function copiesNameDatabase(operations: readonly AnyMongoMigrationOperation[]): boolean {
  return stepsOf(operations).some(
    ({ command }) =>
      'command' in command && copyTargetOfCommand(command.command)?.database !== undefined,
  );
}

type Listed = Readonly<Record<string, unknown>>;

function optionsOf(collection: Listed): object {
  const options = collection['options'];
  return typeof options === 'object' && options !== null ? options : {};
}

/** Those of `sources` that look as MongoDB makes a collection for a write to a name that is free: no option, no validator and no index but the one on `_id`. */
async function collectionsMadeByWrite(
  sources: readonly string[],
  listed: readonly Listed[],
  inspection: Inspection,
): Promise<ReadonlySet<string>> {
  const found = new Set<string>();
  for (const name of new Set(sources)) {
    const collection = listed.find((entry) => entry['name'] === name);
    if (collection === undefined || Object.keys(optionsOf(collection)).length > 0) continue;
    if (collection['type'] !== undefined && collection['type'] !== 'collection') continue;
    const indexes = await inspection.listIndexes(new ListIndexesCommand(name));
    if (indexes.every((index) => index['name'] === '_id_')) found.add(name);
  }
  return found;
}

/**
 * The failure that stops `db migrate` before it drops a collection that a pending rename has probably filled already, in an earlier run that then stopped. The next run starts at the drop again in two cases: `db migrate` of 8.0.1 did not record the finished migrations of a run that stopped, and with any release one migration written by hand can both drop and rename.
 *
 * `operations` are those still to run, of the contract space `space`. A rename whose source is missing, and whose target the run removes first, is bound to fail. A source that looks as if MongoDB had made it for a write counts as missing too when the collection to drop has a validator: every collection a Prisma 8 contract manages gets one, so the source had one before the rename. This can stop a healthy run, which goes on once the collection to drop has another name. See ADR 190, "A drop whose name an earlier run has filled again", also for the states it does not see.
 */
export async function dropOfRenamedCollection(
  operations: readonly AnyMongoMigrationOperation[],
  migrations: readonly PlannedMigration[],
  { inspection, countDocuments, databaseOf }: DatabaseReads,
  space: string,
): Promise<MongoMigrationRunnerFailure | undefined> {
  if (!renamesToDroppedName(operations)) return undefined;
  const listed: readonly Listed[] = await inspection.listCollections(new ListCollectionsCommand());
  const listing = (name: string) => listed.find((entry) => entry['name'] === name);
  const exists = (name: string) => listing(name) !== undefined;
  const pendingRenames = renamesOf(stepsOf(operations));
  const madeByWrite = await collectionsMadeByWrite(
    pendingRenames.map(({ from }) => from),
    listed,
    inspection,
  );
  const collection = listed.find(({ type }) => type === undefined || type === 'collection')?.[
    'name'
  ];
  const namesDatabase = copiesNameDatabase(operations);
  const database =
    namesDatabase && typeof collection === 'string' ? await databaseOf(collection) : undefined;
  const boundToFail = new PendingCollections(operations, exists, database).endangeredDrop(
    ({ renames, failing }) => exists(renames[0].to) || failing === renames[0],
  );
  const found =
    boundToFail ??
    new PendingCollections(
      operations,
      (name) => exists(name) && !madeByWrite.has(name),
      database,
    ).endangeredDrop(({ renames }) => {
      const dropped = listing(renames[0].to);
      return dropped !== undefined && Object.hasOwn(optionsOf(dropped), 'validator');
    });
  if (found === undefined) return undefined;

  const { failing, renames } = found;
  const { from, to: name } = renames[0];
  const migrationAt = (index: number) =>
    migrationNameOf(migrations.find(({ start, end }) => start <= index && index < end));
  const dropping = migrationAt(found.operation);
  const renaming = migrationAt(failing.operation);
  if (dropping === undefined || renaming === undefined) return undefined;

  /** The collection that looks made for a write and that the pending renames lead to `collection`. */
  const madeSourceOf = (collection: string, before: number): string | undefined => {
    if (madeByWrite.has(collection)) return collection;
    const earlier = pendingRenames
      .filter(({ to, step }) => to === collection && step < before)
      .at(-1);
    return earlier && madeSourceOf(earlier.from, earlier.step);
  };
  const made = boundToFail === undefined ? madeSourceOf(failing.from, failing.step) : undefined;

  const ofApplication = space === APP_SPACE_ID;
  const databaseUnknown = namesDatabase && database === undefined;
  const stillToRename = `Migration ${JSON.stringify(renaming)} is still to rename collection ${failing.from} to ${failing.to}`;
  const sourceMissing = (source: string) =>
    `${stillToRename}, but the database has no ${source}, and nothing before that can make one`;
  const holdsThem = `${name} holds the documents that were in ${from}`;
  const undo = (condition: string, inTheWay?: string) =>
    dropping === renaming
      ? sameMigrationSteps(renames, ofApplication, condition, inTheWay)
      : [followStep(condition)];
  const mayHold = `Nothing was dropped in this contract space: migration ${JSON.stringify(dropping)} would drop collection ${name}, which may hold the documents of collection ${from}`;
  const stop: Stop =
    made !== undefined
      ? {
          summary: mayHold,
          safeToRun: `${made} was filled on purpose, and ${EARLIER_STOP_CORRECTED}`,
          ...madeByWriteStop({
            stillToRename: `${stillToRename}${made === failing.from ? '' : `, which the pending migrations make from ${made}`}`,
            name,
            from,
            made,
            counts: { dropped: await countDocuments(name), made: await countDocuments(made) },
            undo: undo(`an earlier run renamed the real ${made}`, made),
          }),
        }
      : exists(name)
        ? {
            summary: mayHold,
            safeToRun: `${name} does not hold the documents that were in ${from}, the application's writes to ${name} are stopped, what you still need of ${name} is backed up, and ${EARLIER_STOP_CORRECTED}`,
            why: `${sourceMissing(failing.from)}: an earlier db migrate that stopped may have renamed it already, and then ${name} holds the only copy of the documents that were in ${from}.`,
            steps: [
              choice(
                `Look at what ${name} holds, and find out whether it holds the documents that were in ${from}. ${neitherSignNorUpdate(`, which can drop ${name}`)}`,
              ),
              ...undo(holdsThem),
              followStep('db migrate of Prisma 8.0.1 ever stopped on this database'),
              ...otherSourceSteps(name, from, failing.from),
            ],
          }
        : {
            summary: `Nothing was dropped in this contract space: collections ${from} and ${name} are both missing, and their documents may be gone`,
            safeToRun: 'no db migrate has stopped on this database',
            why: `${sourceMissing(from)}: an earlier db migrate that stopped may have renamed it, and a later one may have dropped it under the name ${name}.`,
            steps: [
              choice(
                `Look for ${from} in a backup made before the first db migrate that stopped. ${neitherSignNorUpdate()}`,
              ),
              followStep('a db migrate has stopped on this database'),
              choice(
                `If no db migrate has stopped on this database, restore ${from}, and run the command again. Only if you know that ${from} held nothing, create it empty instead`,
              ),
            ],
          };
  const unknown = databaseUnknown
    ? ' A pending copy names the database it writes into, and Prisma could not read the name of this one.'
    : '';
  const { fix, nextActions } = adviceOfSteps([
    ...stop.steps,
    ...(databaseUnknown
      ? ofApplication
        ? [
            edit(
              `Only if ${stop.safeToRun}: if the copy that names a database writes into this one, and no database has finished its migration, take the name of the database out of it`,
            ),
            runMigrationTs(
              `Only if ${stop.safeToRun}: after you took the name of the database out of the copy`,
            ),
            choice(
              `Only if ${stop.safeToRun}: once the file with the changed copy has run, run the command again`,
            ),
            goAroundLink(
              `${stop.safeToRun}, the copy that names a database writes into this one, and a database has finished its migration`,
            ),
          ]
        : [
            choice(
              `Only if ${stop.safeToRun}: if the copy that names a database writes into this one, only a new version of the extension can take the name out of it, so run the command again once you have that version`,
            ),
          ]
      : []),
  ]);
  return migrationRunnerFailure('MIGRATION.PRECHECK_FAILED', stop.summary, {
    why: `${stop.why}${unknown}`,
    fix,
    nextActions,
    meta: {
      operationId: operations[found.operation]?.id,
      droppedCollection: name,
      renamedCollection: from,
      droppingMigration: dropping,
      renamingMigration: renaming,
    },
  });
}

const PRECHECK_FAILED_URL =
  'https://www.prisma.io/docs/orm/reference/error-reference/MIGRATION.PRECHECK_FAILED';

/** A stop of 8.0.1 that has been corrected is no danger any more, so a step can't ask that there was none. */
const EARLIER_STOP_CORRECTED =
  'the upgrade instructions are done if db migrate of Prisma 8.0.1 ever stopped on this database';

/** What a stop says: what happened and what is at stake in `why`, on one line, and what to do in `steps`, with the warnings where somebody would act against them. */
interface Stop {
  readonly summary: string;
  /** What has to be true before the run may drop the collection. Somebody may read only one step, so each that leads to another run names it. */
  readonly safeToRun: string;
  readonly why: string;
  readonly steps: readonly NextAction[];
}

/** The step to the upgrade instructions, for when `condition` holds. */
function followStep(condition: string): NextAction {
  return {
    kind: 'open-url',
    label: `If ${condition}, follow "mongo-recorded-migrations" in the upgrade instructions`,
    url: APP_UPGRADE_GUIDES_URL,
  };
}

/** The warning of the first step, at which somebody could take either command for the way on. It holds whatever they find out, until the run has finished. */
function neitherSignNorUpdate(updateCan = ''): string {
  return `Until db migrate has finished, run neither db sign, except as the upgrade instructions say, because it compares only the schema and can record data changes that never ran, nor db update${updateCan}`;
}

/** The words that run the command again once `name` is renamed. A write that came too late makes it anew, and the run would drop it with that document. */
function runWithout(name: string): string {
  return `see that ${name} does not exist, and run the command again, which then drops nothing. If ${name} exists again, the application has written to it: first rename it, too, to another unused name, and copy what you need of it into the new ${name} after the run`;
}

/** The step when a pending migration needs the collection to drop under its name, for when `condition` holds. */
function keepNameStep(condition: string, name: string): NextAction {
  return {
    kind: 'open-url',
    label: `Only if ${condition}, and a pending migration reads or changes ${name} before the drop, don't rename ${name}, and follow "A MongoDB collection whose documents a drop would delete"`,
    url: PRECHECK_FAILED_URL,
  };
}

/** What to do when the collection to drop does not hold the documents of `from`, and `missing` has to be there for the rename. The one to drop is renamed first: beside it, a `missing` that is created empty looks as if MongoDB had made it for a write, and the run would stop again. */
function otherSourceSteps(name: string, from: string, missing: string): readonly NextAction[] {
  const unrelated = `${name} does not hold the documents that were in ${from}`;
  const only = `Only if ${unrelated}, no pending migration reads or changes ${name} before the drop, and ${EARLIER_STOP_CORRECTED}`;
  return [
    keepNameStep(unrelated, name),
    choice(
      `${only}: ${stopWrites(`${name} and ${missing}`, `the run has finished and what you need of ${name} is copied back`)}`,
    ),
    choice(
      `${only}, and only once the writes are stopped: rename ${name} to an unused name. Don't run db update while somebody still needs the renamed collection, because it drops that one`,
    ),
    choice(
      `${only}, and only once ${name} has an unused name and the writes are still stopped: restore ${missing}, or create it empty if it held nothing. If it exists again, because the application has written to it, keep it, and restore the others into it. In each case, give it the validator and the indexes that it had, which stand in the ops.json of the finished migrations: without them, the run fails at its end`,
    ),
    choice(
      `${only}, and only once ${missing} is there again and the writes are still stopped: ${runWithout(name)}`,
    ),
    choice(
      `${only}, and only once that run has finished: copy the documents that you still need from the collection set aside into the new ${name}, or the name that a later migration of that run gave it, before the application writes again. First make the changes in them that the migrations of that run made to documents, because no run makes them again`,
    ),
  ];
}

function capitalized(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

function holdsText(collection: string, documents: number): string {
  return `${collection} holds ${documents} ${documents === 1 ? 'document' : 'documents'}`;
}

/** The stop at a collection that exists but looks made for a write: the numbers and the two causes, and what to do about each. */
function madeByWriteStop(stop: {
  readonly stillToRename: string;
  readonly name: string;
  readonly from: string;
  readonly made: string;
  readonly counts: {
    readonly dropped: number | undefined;
    readonly made: number | undefined;
  };
  readonly undo: readonly NextAction[];
}): Pick<Stop, 'why' | 'steps'> {
  const { stillToRename, name, from, made, counts, undo } = stop;
  /** Neither the collections nor the renames show what `made` was copied from. */
  const bringUpToDate = `${stopWrites(`${name} and the collection that ${made} was copied from`, `the run has finished and what only ${name} held is copied back`)}. Then compare ${made} with the collection it was copied from, which is often ${name}, and bring into ${made} what changed there after the copy, deletions included, because pending migrations can change those documents, too. If you don't know which collection that is, or a difference is unclear, stop here. Note, too, which documents that you need only ${name} holds, also ones written after a stop`;
  const copyIsKept = `Only if ${made} was filled on purpose, no pending migration reads or changes ${name} before the drop, and ${EARLIER_STOP_CORRECTED}`;
  const counted = counts.dropped !== undefined && counts.made !== undefined;
  const numbers =
    counts.dropped === undefined || counts.made === undefined
      ? 'Prisma could not count the documents of both collections.'
      : `${holdsText(name, counts.dropped)}, and ${holdsText(made, counts.made)}.`;
  return {
    why: `${numbers} ${stillToRename}, but ${made} looks as if MongoDB made it for a write: it has no validator and no index, while ${name} has a validator.`,
    steps: [
      choice(
        `Find out which of the two it is. Either a migration or a script filled ${made} on purpose, and then it holds about as many documents as the collection it was copied from. Or an earlier db migrate renamed the real ${made} and then stopped, and MongoDB made ${made} again for a write; then ${made} holds only a few documents, all recent, and ${name} holds the only copy of those that were in ${from}. ${
          counted
            ? ''
            : `Count the documents in mongosh, with db.getCollection(${JSON.stringify(name)}).countDocuments() and db.getCollection(${JSON.stringify(made)}).countDocuments(). `
        }If you cannot tell which it is, change nothing. ${neitherSignNorUpdate(`, which can drop ${name}`)}`,
      ),
      ...(counts.made === 0
        ? [
            choice(
              `${made} was empty when Prisma counted, so neither fits. ${capitalized(stopWrites(`${made} and ${name}`, 'the run has finished'))}, and count the documents in ${made} again. If it holds some now, find out which of the two it is`,
            ),
            choice(
              `Only once the writes are stopped and ${made} is still empty: rename ${made} to an unused name, and don't drop it, so that nothing can be lost. Then look at what ${name} holds, and run the command again, which then says what to do about ${name}`,
            ),
          ]
        : []),
      {
        kind: 'open-url',
        label: `Only if ${made} was filled on purpose, and db migrate of Prisma 8.0.1 ever stopped on this database, first follow "mongo-recorded-migrations" in the upgrade instructions`,
        url: APP_UPGRADE_GUIDES_URL,
      },
      keepNameStep(`${made} was filled on purpose`, name),
      choice(`${copyIsKept}: ${bringUpToDate}`),
      choice(
        `${copyIsKept}, and only once the writes are stopped and ${made} is up to date: rename ${name} to an unused name. Don't run db update while somebody still needs the renamed collection, because it drops that one`,
      ),
      choice(
        `${copyIsKept}, and only once ${name} has an unused name and the writes are still stopped: ${runWithout(name)}`,
      ),
      choice(
        `${copyIsKept}, and only once that run has finished: copy the documents that you need and that only ${name} held from the collection set aside into the new ${name}, or the name that a later migration of that run gave it, before the application writes again. First make the changes in them that the migrations of that run made to documents, because no run makes them again`,
      ),
      {
        kind: 'open-url',
        label: `If neither fits, because ${name} does not hold the documents that were in ${from}, and ${made} holds only what the application has written since ${made} was gone, follow "A MongoDB collection whose documents a drop would delete", which keeps both`,
        url: PRECHECK_FAILED_URL,
      },
      ...undo,
    ],
  };
}

/** How to undo the renames of the one migration that also drops, so that it can run again. Somebody may read only one of the steps, so each names `condition`, the sign that the renames ran. `madeByWrite` is the collection that took a freed name since, and is in the way. */
function sameMigrationSteps(
  renames: readonly [Rename, ...Rename[]],
  ofApplication: boolean,
  condition: string,
  madeByWrite?: string,
): readonly NextAction[] {
  const { from, to } = renames[0];
  const back = [...renames]
    .reverse()
    .map(
      (rename) =>
        `db.getCollection(${JSON.stringify(rename.to)}).renameCollection(${JSON.stringify(rename.from)})`,
    )
    .join(', then ');
  const mayUndo = `Only if ${condition}, ${EARLIER_STOP_CORRECTED}, and no data transform of this migration still needs a check or a filter`;
  /** Where the run puts the documents of `madeByWrite`: no model reads a collection of the old name after it. */
  const takesFreedName = (renames.at(-1) ?? renames[0]).to;
  const undone = renames.length === 1 ? 'the rename is undone' : 'the renames are undone';
  const moved = [
    ...new Set([
      ...renames.flatMap((rename) => [rename.to, rename.from]),
      ...(madeByWrite === undefined ? [] : [madeByWrite]),
    ]),
  ];
  const repeats = `If ${condition}, and it was a run of another release that stopped, this migration runs again from its first op. First look at its data transforms. One that must not change the documents twice needs a check, and a filter in its run that leaves out those changed already. One that fills ${from} from ${to} with $out needs a check that finds the documents of ${to} missing in ${from}, because from a missing ${to} it empties ${from}`;
  return [
    followStep(`${condition}, and db migrate of Prisma 8.0.1 stopped on this database`),
    ...(ofApplication
      ? [
          edit(
            `${repeats}. If no database has finished the migration, add these in its migration.ts`,
          ),
          runMigrationTs('After you added the checks and filters in migration.ts'),
          choice(
            'If a database has finished the migration, and one of its data transforms needs a check or a filter, stop here and go around the migration',
          ),
          goAroundLink(
            'a database has finished the migration, and one of its data transforms needs a check or a filter',
          ),
        ]
      : [
          choice(
            `${repeats}. ${EXTENSION_MIGRATION_TEXT}: stop here until you have a version that adds these`,
          ),
        ]),
    choice(
      `${mayUndo}: ${stopWrites(joinedList(moved), madeByWrite === undefined ? 'the run has finished' : 'the run has finished and the documents are copied back')}`,
    ),
    ...(madeByWrite === undefined
      ? []
      : [
          choice(
            `${mayUndo}, and only once the writes are stopped: rename ${madeByWrite} to an unused name. Don't run db update while somebody still needs the renamed collection, because it drops that one`,
          ),
        ]),
    choice(
      `${mayUndo}, and only once the writes are stopped${madeByWrite === undefined ? '' : ` and ${madeByWrite} has an unused name`}: undo the ${renames.length === 1 ? 'rename' : 'renames'} in mongosh with ${back}. Don't run db update before the run has finished, because it can drop a collection under its old name`,
    ),
    choice(
      `${mayUndo}, and only once ${undone} and the writes are still stopped: ${runWithout(to)}`,
    ),
    ...(madeByWrite === undefined
      ? []
      : [
          choice(
            `${mayUndo}, and only once that run has finished: copy the documents that you need from the collection that was ${madeByWrite} into ${takesFreedName}, or the name that a later migration of that run gave it, before the application writes again. First make the changes in them that this migration and the later ones of that run made to documents, because no run makes them again`,
          ),
        ]),
  ];
}
