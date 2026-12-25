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
import { migrationNameOf, type PlannedMigration } from './mongo-planned-migrations';

export interface UnfinishedMigrationDependencies {
  readonly prismaCollectionOps: PrismaCollectionOperations;
  readonly inspectionExecutor: MongoInspectionCommandVisitor<Promise<Record<string, unknown>[]>>;
  /** The name of the database that `collection` is in, or `undefined` when it could not be read. */
  readonly databaseOf: (collection: string) => Promise<string | undefined>;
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
  { prismaCollectionOps }: UnfinishedMigrationDependencies,
  run: SpaceApply,
  first: PlannedMigration | undefined,
): Promise<MongoMigrationRunnerFailure | undefined> {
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
  progress.beforeFirstChange = async () => {
    const taken = await prismaCollectionOps.takeOverUnfinishedMigration(
      space,
      found.run,
      unfinished.runId,
    );
    if (taken.kind !== 'found') return takenOverFailure(run);
    unfinished.owner = unfinished.runId;
    // The other run may have added an operation since this one read the record and decided by it.
    return taken.unfinished.operations.length === found.operations.length
      ? undefined
      : takenOverFailure(run);
  };
  return undefined;
}

/** After operation `operationIndex` of the plan has finished: records it, once an operation of the run has changed the database. */
export async function noteFinishedOperation(
  dependencies: UnfinishedMigrationDependencies,
  run: SpaceApply,
  migration: PlannedMigration,
  operationIndex: number,
): Promise<MongoMigrationRunnerFailure | undefined> {
  const { space, progress, unfinished } = run;
  const { edge } = migration;
  const name = migrationNameOf(migration);
  if (isPrismaContractSpace(space) || edge === undefined || name === undefined) return undefined;
  if (!unfinished.written && !progress.operationsChangedDatabase) return undefined;
  progress.notingOperation = true;
  const operations = run.options.plan.operations
    .slice(migration.start, operationIndex + 1)
    .map(finishedOperationOf);
  const live = await liveCollections(dependencies);
  const database = await ownDatabase(dependencies, operations, live);
  const written = await write(dependencies, run, {
    run: unfinished.runId,
    migration: { name, from: edge.from, to: edge.to },
    operations,
    collections: collectionsLeftBy(operations, live, database),
  });
  progress.notingOperation = false;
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

/** Writes the record of `content`: whole the first time, which on a database without a signature needs a document of its own, and then only the operation that is new. */
async function write(
  { prismaCollectionOps }: UnfinishedMigrationDependencies,
  run: SpaceApply,
  content: UnfinishedMigration,
): Promise<boolean> {
  const { space, unfinished, signature } = run;
  const last = content.operations.at(-1);
  if (signature === null) {
    const profileHash = run.options.destinationContract.profileHash ?? '';
    const written = await prismaCollectionOps.initUnfinishedMigration(space, content, profileHash);
    if (written) {
      run.signature = { storageHash: content.migration.from, profileHash, invariants: [] };
    }
    return written;
  }
  const { storageHash } = signature;
  return unfinished.written && last !== undefined
    ? prismaCollectionOps.addFinishedOperation(
        space,
        { storageHash, recordOwner: unfinished.runId },
        last,
        content.collections,
      )
    : prismaCollectionOps.writeUnfinishedMigration(
        space,
        { storageHash, recordOwner: unfinished.owner },
        content,
      );
}
