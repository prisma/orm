import type {
  FinishedOperation,
  PrismaCollectionOperations,
  UnfinishedMigration,
} from '@internal/family-mongo/control-adapter';
import {
  isPrismaContractSpace,
  migrationRunnerFailure,
} from '@internal/framework-components/control';
import {
  ListCollectionsCommand,
  type MongoInspectionCommandVisitor,
} from '@internal/mongo-query-ast/control';
import type { AnyMongoCommand } from '@internal/mongo-query-ast/execution';
import { beforeChange } from './mongo-apply-progress';
import {
  type MongoMigrationRunnerFailure,
  type SpaceApply,
  signatureMovedSinceRead,
  takenOverFailure,
} from './mongo-apply-records';
import { copyTargetOfCommand, sourcesOfCopy } from './mongo-copy-target';
import {
  collectionsLeftBy,
  commandsOf,
  copiesNameDatabase,
  finishedOperationOf,
  type LiveCollection,
} from './mongo-finished-operations';
import { finishedRemovals } from './mongo-pending-removals';
import { migrationNameOf, type PlannedMigration } from './mongo-planned-migrations';
import { afterRepeatedCopy, type FinishedPositions, resumeOf } from './mongo-resume';
import { repeatedCopyRefusal, resumeRefusal } from './mongo-resume-refusals';

export interface UnfinishedMigrationDependencies {
  readonly prismaCollectionOps: PrismaCollectionOperations;
  readonly inspectionExecutor: MongoInspectionCommandVisitor<Promise<Record<string, unknown>[]>>;
  /** The name of the database that `collection` is in, or `undefined` when it could not be read. */
  readonly databaseOf: (collection: string) => Promise<string | undefined>;
  /** Whether a read returns a document. */
  readonly finds: (command: AnyMongoCommand) => Promise<boolean>;
}

/** The name of the database the run works on, read only when a copy of `operations` names a database to compare it with. */
async function ownDatabase(
  { databaseOf }: UnfinishedMigrationDependencies,
  operations: readonly FinishedOperation[],
  live: readonly LiveCollection[],
): Promise<string | undefined> {
  const collection = live.find(({ uuid }) => uuid !== undefined);
  return collection !== undefined && copiesNameDatabase(operations)
    ? databaseOf(collection.name)
    : undefined;
}

async function liveCollections({
  inspectionExecutor,
}: UnfinishedMigrationDependencies): Promise<readonly LiveCollection[]> {
  const listed = await inspectionExecutor.listCollections(new ListCollectionsCommand());
  return listed.flatMap(({ name, info }) => {
    if (typeof name !== 'string') return [];
    const uuid: unknown =
      typeof info === 'object' && info !== null ? Reflect.get(info, 'uuid') : undefined;
    return [{ name, uuid: uuid === undefined || uuid === null ? undefined : uuidText(uuid) }];
  });
}

function uuidText(uuid: unknown): string {
  const toText: unknown = Object(uuid).toString;
  return typeof toText === 'function' ? String(Reflect.apply(toText, uuid, ['hex'])) : String(uuid);
}

/** The failure of a run that finds a record in a form it doesn't know. */
function laterFormFailure(space: string): MongoMigrationRunnerFailure {
  return migrationRunnerFailure(
    'MIGRATION.PRECHECK_FAILED',
    'Nothing was changed: a migration of this database is unfinished, and a later release of Prisma 8 recorded what has finished of it',
    {
      why: `This release cannot read that record, which is in the contract signature of space "${space}", so it does not know where to go on. Finish the migration with db migrate of the release that started it, or of a later one.`,
      meta: { reason: 'unfinishedMigrationForm', spaceId: space },
    },
  );
}

/**
 * Before the first migration: reads what an earlier run recorded of it. The record stays the other run's until just before this one changes the database, so that a run which changes nothing doesn't stop one that still works. Then this run takes it over, and the other stops before its next operation.
 *
 * `db update` and `db init` change the database in another way than the migration, so they remove the record instead, in whatever form it is. That is before they write the signature too: they do so also when no operation has to run.
 */
export async function openUnfinishedMigration(
  dependencies: UnfinishedMigrationDependencies,
  run: SpaceApply,
  first: PlannedMigration | undefined,
): Promise<MongoMigrationRunnerFailure | undefined> {
  const { prismaCollectionOps } = dependencies;
  const { space, progress, unfinished } = run;
  if (isPrismaContractSpace(space) || run.signature === null) return undefined;
  if (first?.edge === undefined || migrationNameOf(first) === undefined) {
    unfinished.owner = (await prismaCollectionOps.readSignatureWithRecordOwner(space)).recordOwner;
    if (unfinished.owner === null) return undefined;
    progress.beforeFirstChange = async () => {
      await prismaCollectionOps.removeUnfinishedMigration(space);
      unfinished.owner = null;
      return undefined;
    };
    return undefined;
  }
  const read = await prismaCollectionOps.readUnfinishedMigration(space);
  if (read.kind === 'none') return undefined;
  if (read.kind === 'laterForm') return laterFormFailure(space);
  const found = read.unfinished;
  unfinished.owner = found.run;
  const { start, end } = first;
  const operations = run.options.plan.operations.slice(start, end);
  const live = await liveCollections(dependencies);
  const database = await ownDatabase(
    dependencies,
    [...found.operations, ...operations.map(finishedOperationOf)],
    live,
  );
  const removed = await finishedRemovals(
    progress.operations.slice(start, end),
    new Set(operations.flatMap(commandsOf).flatMap(sourcesOfCopies)),
    database,
    dependencies.finds,
  );
  const resume = resumeOf(found, operations, live, database, removed);
  if (resume.kind !== 'resume') return resumeRefusal(resume, found, first.edge.dirName, space);
  goOnAt(run, resume);
  progress.resumed = true;
  progress.beforeFirstChange = async () => {
    const taken = await prismaCollectionOps.takeOverUnfinishedMigration(
      space,
      found.run,
      unfinished.runId,
    );
    if (taken.kind !== 'found') return takenOverFailure(run);
    unfinished.owner = unfinished.runId;
    // The other run may have added an operation since this one read the record and decided by it.
    if (taken.unfinished.operations.length !== found.operations.length)
      return takenOverFailure(run);
    return resume.finished.size < found.operations.length
      ? rewriteRecord(dependencies, run, first)
      : undefined;
  };
  return undefined;
}

/** The collections `command` copies from, when it is a copy. */
function sourcesOfCopies(command: unknown): readonly string[] {
  return copyTargetOfCommand(command) === undefined ? [] : sourcesOfCopy(command);
}

function goOnAt({ unfinished }: SpaceApply, { finished, skipped }: FinishedPositions): void {
  unfinished.finished = new Set(finished);
  unfinished.skipped = skipped;
}

/**
 * Before operation `operationIndex` runs its commands: takes over or removes the record, and, when it is a finished copy whose check says that documents are left, decides about the finished operations after it.
 */
export async function beforeOperationRuns(
  dependencies: UnfinishedMigrationDependencies,
  run: SpaceApply,
  migration: PlannedMigration,
  operationIndex: number,
): Promise<MongoMigrationRunnerFailure | undefined> {
  const { unfinished, space, progress, options } = run;
  const position = operationIndex - migration.start;
  if (!unfinished.finished.has(position)) return beforeChange(progress);
  const operations = options.plan.operations.slice(migration.start, migration.end);
  const finished = operations.map(finishedOperationOf);
  const live = await liveCollections(dependencies);
  const database = await ownDatabase(dependencies, finished, live);
  const after = afterRepeatedCopy(operations, unfinished, position, database);
  if (after.kind === 'operationLeftOut') {
    const copy = finished[position];
    return copy === undefined ? undefined : repeatedCopyRefusal(copy, after, space);
  }
  const stopped = await beforeChange(progress);
  if (stopped !== undefined || after.finished.size === unfinished.finished.size) return stopped;
  goOnAt(run, after);
  return rewriteRecord(dependencies, run, migration);
}

/** After operation `operationIndex` of the plan has finished: records it, once an operation of the run has changed the database. `executed` is false for one that was found done or is skipped. */
export async function noteFinishedOperation(
  dependencies: UnfinishedMigrationDependencies,
  run: SpaceApply,
  migration: PlannedMigration,
  operationIndex: number,
  executed: boolean,
): Promise<MongoMigrationRunnerFailure | undefined> {
  const { space, progress, unfinished } = run;
  if (isPrismaContractSpace(space) || migrationNameOf(migration) === undefined) return undefined;
  const position = operationIndex - migration.start;
  const recordedBefore = unfinished.finished.has(position);
  unfinished.finished.add(position);
  if (!unfinished.written && !progress.operationsChangedDatabase) return undefined;
  if (unfinished.written && recordedBefore && !executed) return undefined;
  progress.notingOperation = true;
  const last = !recordedBefore && position === Math.max(...unfinished.finished);
  const failure = await rewriteRecord(
    dependencies,
    run,
    migration,
    unfinished.written && last ? position : undefined,
  );
  progress.notingOperation = false;
  return failure;
}

/** Writes which operations of `migration` have finished, in its order, or adds only the one at `added`, which has to be the last of them. */
async function rewriteRecord(
  dependencies: UnfinishedMigrationDependencies,
  run: SpaceApply,
  migration: PlannedMigration,
  added?: number,
): Promise<MongoMigrationRunnerFailure | undefined> {
  const { unfinished, options } = run;
  const { edge } = migration;
  const name = migrationNameOf(migration);
  if (edge === undefined || name === undefined) return undefined;
  const all = options.plan.operations
    .slice(migration.start, migration.end)
    .map(finishedOperationOf);
  const operations = all.filter((_, position) => unfinished.finished.has(position));
  const live = await liveCollections(dependencies);
  const database = await ownDatabase(dependencies, operations, live);
  const written = await write(
    dependencies,
    run,
    {
      run: unfinished.runId,
      migration: { name, from: edge.from, to: edge.to },
      operations,
      collections: collectionsLeftBy(operations, live, database),
    },
    added === undefined ? undefined : all[added],
  );
  if (!written) {
    return (
      (await signatureMovedSinceRead(dependencies.prismaCollectionOps, run, migration)) ??
      takenOverFailure(run)
    );
  }
  unfinished.owner = unfinished.runId;
  unfinished.written = true;
  return undefined;
}

/** Writes the record of `content`, or only the operation `added` to it. On a database without a signature the first write needs a document of its own. */
async function write(
  { prismaCollectionOps }: UnfinishedMigrationDependencies,
  run: SpaceApply,
  content: UnfinishedMigration,
  added: FinishedOperation | undefined,
): Promise<boolean> {
  const { space, unfinished, signature } = run;
  if (signature === null) {
    const profileHash = run.options.destinationContract.profileHash ?? '';
    const written = await prismaCollectionOps.initUnfinishedMigration(space, content, profileHash);
    if (written) {
      run.signature = { storageHash: content.migration.from, profileHash, invariants: [] };
    }
    return written;
  }
  const { storageHash } = signature;
  return added === undefined
    ? prismaCollectionOps.writeUnfinishedMigration(
        space,
        { storageHash, recordOwner: unfinished.owner },
        content,
      )
    : prismaCollectionOps.addFinishedOperation(
        space,
        { storageHash, recordOwner: unfinished.runId },
        added,
        content.collections,
      );
}
