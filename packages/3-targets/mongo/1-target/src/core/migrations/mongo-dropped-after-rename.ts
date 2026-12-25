import { migrationRunnerFailure } from '@internal/framework-components/control';
import {
  type AnyMongoMigrationOperation,
  CreateCollectionCommand,
  CreateIndexCommand,
  DropCollectionCommand,
  isMongoDmlOperation,
  ListCollectionsCommand,
  type MongoInspectionCommandVisitor,
  RenameCollectionCommand,
} from '@internal/mongo-query-ast/control';
import type { MongoQueryPlan } from '@internal/mongo-query-ast/execution';
import type { MongoMigrationRunnerFailure } from './mongo-apply-records';
import { copyTargetOf } from './mongo-copy-target';
import { migrationNameOf, type PlannedMigration } from './mongo-planned-migrations';
import { UPGRADE_SECTION } from './mongo-recorded-migrations';

/** A pending drop of `name`, and the later pending rename that gives the name to `from`. */
interface DropBeforeRename {
  readonly name: string;
  readonly from: string;
  readonly drop: number;
  readonly rename: number;
}

function planMayCreate(plan: MongoQueryPlan, collection: string): boolean {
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
      return copyTargetOf(plan)?.collection === collection;
    case 'aggregate':
      return command.pipeline.some(({ kind }) => kind === 'out' || kind === 'merge');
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

/** Whether `operation` can make a collection of that name. MongoDB also creates one for an index and for a document written to it. */
function mayCreate(operation: AnyMongoMigrationOperation, collection: string): boolean {
  if (isMongoDmlOperation(operation)) {
    return operation.run.some((plan) => planMayCreate(plan, collection));
  }
  return operation.execute.some(
    ({ command }) =>
      ((command instanceof CreateCollectionCommand || command instanceof CreateIndexCommand) &&
        command.collection === collection) ||
      (command instanceof RenameCollectionCommand && command.to === collection),
  );
}

function dropsCollection(operation: AnyMongoMigrationOperation, collection: string): boolean {
  return (
    !isMongoDmlOperation(operation) &&
    operation.execute.some(
      ({ command }) =>
        command instanceof DropCollectionCommand && command.collection === collection,
    )
  );
}

/** The drops whose name a later rename takes, where no operation makes the collection to rename. */
function dropsBeforeRenames(
  operations: readonly AnyMongoMigrationOperation[],
): readonly DropBeforeRename[] {
  return operations.flatMap((operation, rename) => {
    if (isMongoDmlOperation(operation)) return [];
    return operation.execute.flatMap(({ command }) => {
      if (!(command instanceof RenameCollectionCommand)) return [];
      const { collection: from, to: name } = command;
      const before = operations.slice(0, rename);
      const drop = before.map((earlier) => dropsCollection(earlier, name)).lastIndexOf(true);
      if (drop === -1 || before.some((earlier) => mayCreate(earlier, from))) return [];
      if (before.slice(drop + 1).some((earlier) => mayCreate(earlier, name))) return [];
      return [{ name, from, drop, rename }];
    });
  });
}

/**
 * The failure that stops `db migrate` before it drops a collection that a pending rename has probably filled already, in an earlier run that then stopped. `db migrate` of 8.0.1 did not record the finished migrations of such a run, so the next run starts at the drop again.
 *
 * `operations` are those still to run. The rename is bound to fail when its source is missing and nothing makes it, so this stops no run that could finish. It cannot see the state when the source exists again, because an old version of the application wrote to it, or when the later migration created the dropped name anew: a first run looks the same.
 */
export async function dropOfRenamedCollection(
  operations: readonly AnyMongoMigrationOperation[],
  migrations: readonly PlannedMigration[],
  inspection: MongoInspectionCommandVisitor<Promise<Record<string, unknown>[]>>,
): Promise<MongoMigrationRunnerFailure | undefined> {
  const drops = dropsBeforeRenames(operations);
  if (drops.length === 0) return undefined;
  const listed = await inspection.listCollections(new ListCollectionsCommand());
  const exists = (collection: string) => listed.some(({ name }) => name === collection);
  const found = drops.find(({ from }) => !exists(from));
  if (found === undefined) return undefined;

  const { name, from } = found;
  const migrationAt = (index: number) =>
    migrationNameOf(migrations.find(({ start, end }) => start <= index && index < end));
  const dropping = migrationAt(found.drop);
  const renaming = migrationAt(found.rename);
  if (dropping === undefined || renaming === undefined) return undefined;

  const { summary, why } = exists(name)
    ? {
        summary: `Nothing was dropped: migration ${JSON.stringify(dropping)} would drop collection ${name}, which may hold the documents of collection ${from}`,
        why:
          dropping === renaming
            ? sameMigrationText(name, from, renaming)
            : `${missingText(name, from, renaming)} An earlier db migrate may have renamed it already and then stopped, without recording the migrations it had finished, as Prisma 8.0.1 did. Then ${name} holds the documents that were in ${from}. Do not drop ${name}, and do not run db sign or db update. Follow ${UPGRADE_SECTION}: it says how to see where the documents are, and how to correct the contract signature. ${otherReasonText(from)}`,
      }
    : {
        summary: `Nothing was dropped: collections ${from} and ${name} are both missing, and their documents may be gone`,
        why: `${missingText(name, from, renaming)} An earlier db migrate may have renamed it, and a later one may have dropped it under the name ${name}, as can happen after a stop of Prisma 8.0.1. Look for ${from} in a backup made before the first db migrate that stopped. Do not run db sign or db update. If a db migrate has stopped on this database, follow ${UPGRADE_SECTION}, which says what to restore. ${otherReasonText(from)}`,
      };
  return migrationRunnerFailure('MIGRATION.PRECHECK_FAILED', summary, {
    why,
    meta: {
      operationId: operations[found.drop]?.id,
      droppedCollection: name,
      renamedCollection: from,
      droppingMigration: dropping,
      renamingMigration: renaming,
    },
  });
}

function missingText(name: string, from: string, renaming: string): string {
  return `Migration ${JSON.stringify(renaming)} is still to rename collection ${from} to ${name}, but the database has no ${from}, and no operation before that makes one.`;
}

function otherReasonText(from: string): string {
  return `If ${from} is missing for another reason, restore it, or create it empty if it held nothing, then run the command again.`;
}

function sameMigrationText(name: string, from: string, migration: string): string {
  const rename = `db.getCollection(${JSON.stringify(name)}).renameCollection(${JSON.stringify(from)})`;
  return `${missingText(name, from, migration)} An earlier db migrate may have stopped in this migration after the rename. Its drop has no check, so it would run again. If db migrate of Prisma 8.0.1 stopped on this database, first follow ${UPGRADE_SECTION}. Otherwise look at ${name}. If it holds the documents that were in ${from}, rename it back with ${rename} in mongosh, then run the command again. ${otherReasonText(from)}`;
}
