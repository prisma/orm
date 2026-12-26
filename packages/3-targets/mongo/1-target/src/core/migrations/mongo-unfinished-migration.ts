import {
  unfinishedMigrationFailure,
  unfinishedMigrationSummary,
} from '@internal/family-mongo/control';
import type {
  FinishedOperation,
  PrismaCollectionOperations,
  UnfinishedMigration,
} from '@internal/family-mongo/control-adapter';
import {
  APP_SPACE_ID,
  isPrismaContractSpace,
  type MigrationOperationPolicy,
  migrationRunnerFailure,
} from '@internal/framework-components/control';
import {
  type AnyMongoMigrationOperation,
  ListCollectionsCommand,
  type MongoInspectionCommandVisitor,
} from '@internal/mongo-query-ast/control';
import type { AnyMongoCommand } from '@internal/mongo-query-ast/execution';
import {
  type MongoMigrationRunnerFailure,
  type SpaceApply,
  signatureMovedSinceRead,
  takenOverFailure,
} from './mongo-apply-records';
import {
  collectionsLeftBy,
  copiesNameDatabase,
  finishedOperationOf,
  type LiveCollection,
} from './mongo-finished-operations';
import { outCopySources } from './mongo-out-copy-reruns';
import { stepsText } from './mongo-plan-text';
import { migrationNameOf, type PlannedMigration } from './mongo-planned-migrations';
import { type FinishedPositions, madeByHandAt, resumeOf } from './mongo-resume';
import {
  copyMadeByHandText,
  removalsToComeText,
  repairStep,
  resumeRefusal,
} from './mongo-resume-refusals';

export interface UnfinishedMigrationDependencies {
  readonly prismaCollectionOps: PrismaCollectionOperations;
  readonly inspectionExecutor: MongoInspectionCommandVisitor<Promise<Record<string, unknown>[]>>;
  /** The name of the database that `collection` is in, or `undefined` when it could not be read. */
  readonly databaseOf: (collection: string) => Promise<string | undefined>;
  /** Whether a read returns a document. */
  readonly finds: (command: AnyMongoCommand) => Promise<boolean>;
  /** Whether an operation has a check, and it holds. */
  readonly checkHolds: (operation: AnyMongoMigrationOperation | undefined) => Promise<boolean>;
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
 * `db update` and `db init` change the application's space in another way than its migrations, so they refuse there. The planner has looked already; this finds a migration that was begun since, or that has made a copy or an operation without a check since.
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
    const begun = unfinishedMigrationSummary(
      space,
      await prismaCollectionOps.readUnfinishedMigration(space),
    );
    return begun === undefined ? undefined : unfinishedMigrationFailure(begun);
  }
  const read = await prismaCollectionOps.readUnfinishedMigration(space);
  if (read.kind === 'none') return undefined;
  if (read.kind === 'laterForm') return laterFormFailure(space);
  const summary = unfinishedMigrationSummary(space, read);
  if (
    summary?.copiedOrUnchecked === true &&
    !run.options.policy.allowedOperationClasses.includes('data')
  ) {
    return unfinishedMigrationFailure(summary);
  }
  const found = read.unfinished;
  unfinished.owner = found.run;
  const { start, end } = first;
  const operations = run.options.plan.operations.slice(start, end);
  const live = await liveCollections(dependencies);
  const database = await ownDatabase(
    dependencies,
    [...found.operations, ...run.options.plan.operations.map(finishedOperationOf)],
    live,
  );
  const resume = await resumeOf(
    found,
    { operations: progress.operations, stored: operations, length: end - start },
    {
      live,
      database,
      finds: dependencies.finds,
      checkHolds: (index) => dependencies.checkHolds(progress.operations[index]),
    },
  );
  if (resume.kind !== 'resume') return resumeRefusal(resume, found, { space, ...progress });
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
    // The other run may have added an operation, or gone on to its next migration, since this one read the record and decided by it.
    if (progressOf(taken.unfinished) !== progressOf(found)) return takenOverFailure(run);
    return resume.finished.size < found.operations.length
      ? rewriteRecord(dependencies, run, first)
      : undefined;
  };
  return undefined;
}

/** The failure of `db update` or `db init`, before any space changes, when an earlier run stopped in a migration that the command could not have begun: one with an operation of a class that it may not run, or one that has made a copy or an operation without a check. */
export async function cannotFinishMigration(
  prismaCollectionOps: PrismaCollectionOperations,
  space: string,
  { allowedOperationClasses }: MigrationOperationPolicy,
  first: PlannedMigration | undefined,
  planned: readonly AnyMongoMigrationOperation[],
): Promise<MongoMigrationRunnerFailure | undefined> {
  if (allowedOperationClasses.includes('data') || isPrismaContractSpace(space)) return undefined;
  const unfinished = unfinishedMigrationSummary(
    space,
    await prismaCollectionOps.readUnfinishedMigration(space),
  );
  if (unfinished === undefined) return undefined;
  if (
    space === APP_SPACE_ID ||
    unfinished.migration === undefined ||
    unfinished.copiedOrUnchecked === true
  ) {
    return unfinishedMigrationFailure(unfinished);
  }
  if (first === undefined || migrationNameOf(first) === undefined) {
    return unfinishedMigrationFailure(unfinished, 'otherVersion');
  }
  const classes = planned.slice(first.start, first.end).map(({ operationClass }) => operationClass);
  if (classes.includes('data')) return unfinishedMigrationFailure(unfinished);
  return classes.every((each) => allowedOperationClasses.includes(each))
    ? undefined
    : unfinishedMigrationFailure(unfinished, 'update');
}

const progressOf = ({ migration: { name, from, to }, operations }: UnfinishedMigration): string =>
  JSON.stringify([name, from, to, operations.map(({ hash }) => hash)]);

function goOnAt(
  { unfinished }: SpaceApply,
  { finished, skipped, repeated }: FinishedPositions,
): void {
  unfinished.finished = new Set(finished);
  unfinished.skipped = skipped;
  unfinished.repeated = repeated;
}

/** What a stop says about the next run, which the user has to know before they repair anything: what it still removes, and which finished copies it makes again. */
export async function aboutNextRun(
  dependencies: UnfinishedMigrationDependencies,
  run: SpaceApply,
): Promise<string | undefined> {
  const { space, progress, unfinished, options } = run;
  const migration = progress.migrations[progress.current];
  const { edge } = migration ?? {};
  if (migration === undefined || edge === undefined || migrationNameOf(migration) === undefined) {
    return undefined;
  }
  const removals = removalsToComeText(
    { space, ...progress },
    progress.finished,
    outCopySources(progress),
  );
  const steps = (repairs: readonly string[]) =>
    removals.length + repairs.length === 0
      ? undefined
      : `Before you run the command again:${stepsText([...removals, ...repairs])}`;
  if (unfinished.finished.size === 0) return steps([]);
  const { start, end } = migration;
  const stored = options.plan.operations.slice(start);
  const finished = stored
    .slice(0, end - start)
    .map(finishedOperationOf)
    .filter((_, position) => unfinished.finished.has(position));
  const live = await liveCollections(dependencies);
  const database = await ownDatabase(dependencies, stored.map(finishedOperationOf), live);
  const resume = await resumeOf(
    {
      run: unfinished.runId,
      migration: { name: edge.dirName, from: edge.from, to: edge.to },
      operations: finished,
      collections: collectionsLeftBy(finished, live, database),
    },
    { operations: progress.operations.slice(start), stored, length: end - start },
    {
      live,
      database,
      finds: dependencies.finds,
      checkHolds: (index) => dependencies.checkHolds(progress.operations[start + index]),
    },
  );
  if (resume.kind === 'copyBehind') {
    const { source, heldBy, otherCopies } = resume;
    const copies = [heldBy, ...otherCopies.map((each) => each.heldBy)].flatMap(
      (name) => name ?? [],
    );
    return steps(copies.length === 0 ? [] : [repairStep(source, copies)]);
  }
  if (resume.kind !== 'resume') return steps([]);
  return steps(resume.copies.map(({ source, target }) => repairStep(source, [target])));
}

/** What to say first when a pending `$out` finds its source empty: how to tell the run that the user has made it by hand. `undefined` when nothing is recorded of its migration. */
export async function aboutCopyMadeByHand(
  dependencies: UnfinishedMigrationDependencies,
  { space, progress, options }: SpaceApply,
): Promise<string | undefined> {
  const migration = progress.migrations[progress.current];
  const read = await dependencies.prismaCollectionOps.readUnfinishedMigration(space);
  if (migration === undefined || read.kind !== 'found') return undefined;
  if (read.unfinished.migration.name !== migrationNameOf(migration)) return undefined;
  const { start, end } = migration;
  const stored = options.plan.operations.slice(start, end);
  const live = await liveCollections(dependencies);
  const database = await ownDatabase(dependencies, stored.map(finishedOperationOf), live);
  const made = madeByHandAt(read.unfinished, stored, progress.finished - start, database);
  return made === undefined ? undefined : copyMadeByHandText(space, read.unfinished, made);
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
