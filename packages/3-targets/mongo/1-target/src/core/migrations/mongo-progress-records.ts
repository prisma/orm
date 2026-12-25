import type {
  CollectionIdentity,
  FinishedOperation,
  PrismaCollectionOperations,
} from '@internal/family-mongo/control-adapter';
import { isPrismaContractSpace } from '@internal/framework-components/control';
import {
  ListCollectionsCommand,
  type MongoInspectionCommandVisitor,
} from '@internal/mongo-query-ast/control';
import {
  type MongoMigrationRunnerFailure,
  recordTakenOverFailure,
  type SpaceApply,
  signatureMovedSinceRead,
} from './mongo-apply-records';
import {
  collectionsLeftBy,
  collectionsReplacedSince,
  copiesNameDatabase,
  finishedOperationOf,
  lengthCoveredBy,
  operationMissingFrom,
} from './mongo-operation-progress';
import { migrationNameOf, type PlannedMigration } from './mongo-planned-migrations';

interface RecordDependencies {
  readonly prismaCollectionOps: PrismaCollectionOperations;
  readonly inspectionExecutor: MongoInspectionCommandVisitor<Promise<Record<string, unknown>[]>>;
  /** The name of the database that `collection` is in, or `undefined` when it could not be read. */
  readonly databaseOf: (collection: string) => Promise<string | undefined>;
}

/** The name of the database the run works on, read only when a copy of `operations` names a database to compare it with. */
async function ownDatabase(
  { databaseOf }: RecordDependencies,
  operations: readonly FinishedOperation[],
  live: readonly CollectionIdentity[],
): Promise<string | undefined> {
  const [collection] = live;
  return collection !== undefined && copiesNameDatabase(operations)
    ? databaseOf(collection.name)
    : undefined;
}

/** The collections of the database as MongoDB identifies them. A view and a time series have no uuid. */
async function liveCollections({
  inspectionExecutor,
}: RecordDependencies): Promise<readonly CollectionIdentity[]> {
  const listed = await inspectionExecutor.listCollections(new ListCollectionsCommand());
  return listed.flatMap(({ name, info }) => {
    const uuid: unknown =
      typeof info === 'object' && info !== null ? Reflect.get(info, 'uuid') : undefined;
    if (typeof name !== 'string' || uuid === undefined || uuid === null) return [];
    return [{ name, uuid: uuidText(uuid) }];
  });
}

function uuidText(uuid: unknown): string {
  const toText: unknown = Object(uuid).toString;
  return typeof toText === 'function' ? String(Reflect.apply(toText, uuid, ['hex'])) : String(uuid);
}

function finishedOperationsOf(run: SpaceApply, { start, end }: PlannedMigration) {
  return run.options.plan.operations.slice(start, end).map(finishedOperationOf);
}

/**
 * Before the first operation of `migration`: reads what an earlier run recorded of it, and takes the record over, so that a run which still works on it stops at its next write.
 *
 * This release repeats the operations of a migration that stopped, by their checks. So the record stays as it is until the run has passed the last operation it holds. When a repeated operation destroys what a later one had made, the recorded uuids no longer fit, and that shows. A record that does not fit this migration or this database is left as it is, and the run adds nothing to it, for the same reason.
 *
 * `db update` and `db init` change the database in another way than the migration, so they remove the record before they change anything.
 */
export async function openRecord(
  dependencies: RecordDependencies,
  run: SpaceApply,
  migration: PlannedMigration,
): Promise<MongoMigrationRunnerFailure | undefined> {
  run.record = { ...run.record, state: 'none', covered: 0 };
  if (isPrismaContractSpace(run.space) || run.signature === null) return undefined;
  const { prismaCollectionOps } = dependencies;
  const found = await prismaCollectionOps.readProgress(run.space);
  if (found === undefined) return undefined;
  const { edge } = migration;
  if (edge === undefined || migrationNameOf(migration) === undefined) {
    run.progress.beforeFirstChange = () => prismaCollectionOps.removeProgress(run.space);
    return undefined;
  }
  if (!(await prismaCollectionOps.takeOverProgress(run.space, found.run, run.record.id))) {
    return recordTakenOverFailure(run);
  }
  // Read again: until the takeover, the other run could still add an operation.
  const stored = await prismaCollectionOps.readProgress(run.space);
  if (stored?.run !== run.record.id) return recordTakenOverFailure(run);
  const operations = finishedOperationsOf(run, migration);
  const covered = lengthCoveredBy(stored.operations, operations);
  const live = await liveCollections(dependencies);
  const database = await ownDatabase(dependencies, [...stored.operations, ...operations], live);
  const fits =
    stored.migration.from === edge.from &&
    stored.migration.to === edge.to &&
    operationMissingFrom(stored.operations, operations, database) === undefined &&
    collectionsReplacedSince(stored.collections, live, operations[covered], database).length === 0;
  run.record = { ...run.record, state: fits ? 'kept' : 'left', covered };
  return undefined;
}

/** After operation `operationIndex` of the plan has finished: records it, once an operation of the run has changed the database. */
export async function noteFinishedOperation(
  dependencies: RecordDependencies,
  run: SpaceApply,
  migration: PlannedMigration,
  operationIndex: number,
): Promise<MongoMigrationRunnerFailure | undefined> {
  const { space, progress, record, options } = run;
  const { edge } = migration;
  const name = migrationNameOf(migration);
  if (isPrismaContractSpace(space) || edge === undefined || name === undefined) return undefined;
  if (record.state === 'left') return undefined;
  if (record.state === 'none' && !progress.operationsChangedDatabase) return undefined;
  const finished: readonly FinishedOperation[] = finishedOperationsOf(run, migration).slice(
    0,
    operationIndex - migration.start + 1,
  );
  if (record.state === 'kept' && finished.length < record.covered) return undefined;

  const live = await liveCollections(dependencies);
  const database = await ownDatabase(dependencies, finished, live);
  const profileHash = options.destinationContract.profileHash ?? '';
  progress.notingOperation = true;
  const written = await dependencies.prismaCollectionOps.writeProgress(
    space,
    run.signature,
    {
      run: record.id,
      migration: { name, from: edge.from, to: edge.to },
      operations: finished,
      collections: collectionsLeftBy(finished, live, database),
    },
    profileHash,
  );
  progress.notingOperation = false;
  if (!written) {
    return (
      (await signatureMovedSinceRead(dependencies.prismaCollectionOps, run, migration)) ??
      recordTakenOverFailure(run)
    );
  }
  run.signature ??= { storageHash: edge.from, profileHash, invariants: [] };
  run.record = { ...record, state: 'own' };
  return undefined;
}
