import { migrationRunnerFailure } from '@internal/framework-components/control';
import {
  type AnyMongoDdlCommand,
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

/** Whether `plan` can make the collection. Every write that can create a collection has to be listed here: one that is missing makes the check stop a healthy run. */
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

/** The pending commands, and what they can make of the collections the database has. */
class PendingCollections {
  readonly #steps: readonly Step[];
  readonly #exists: (collection: string) => boolean;

  constructor(
    operations: readonly AnyMongoMigrationOperation[],
    exists: (collection: string) => boolean,
  ) {
    this.#steps = stepsOf(operations);
    this.#exists = exists;
  }

  /** The last drop that would delete documents an earlier run renamed into place: its renames ran last, so the name holds what they brought. */
  endangeredDrop(): EndangeredDrop | undefined {
    return renamesOf(this.#steps)
      .flatMap((rename) => this.#dropBefore(rename) ?? [])
      .at(-1);
  }

  #dropBefore(rename: Rename): EndangeredDrop | undefined {
    const drop = this.#steps
      .filter(
        ({ operation, command }) =>
          operation < rename.operation &&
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
      ({ to, operation }) => to === rename.from && operation > rename.operation,
    );
    return next === undefined || this.#mayBeMadeBetween(next.to, rename.step, next.step)
      ? undefined
      : next;
  }

  #mayExistBefore(collection: string, step: number): boolean {
    return this.#exists(collection) || this.#mayBeMadeBetween(collection, -1, step);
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
    if ('command' in command) return planMayCreate(command, collection);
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

/**
 * The failure that stops `db migrate` before it drops a collection that a pending rename has probably filled already, in an earlier run that then stopped. The next run starts at the drop again in two cases: `db migrate` of 8.0.1 did not record the finished migrations of a run that stopped, and with any release one migration written by hand can both drop and rename.
 *
 * `operations` are those still to run. A rename whose source is missing, and whose target the run removes first, is bound to fail, so this stops no run that could finish. It cannot see the state when the renamed collection exists again, when a pending operation makes it before the rename, for which an index on it is enough, or when a later migration makes the dropped name anew: a first run can look the same. See ADR 190, "One signature write for each migration".
 */
export async function dropOfRenamedCollection(
  operations: readonly AnyMongoMigrationOperation[],
  migrations: readonly PlannedMigration[],
  inspection: MongoInspectionCommandVisitor<Promise<Record<string, unknown>[]>>,
): Promise<MongoMigrationRunnerFailure | undefined> {
  if (!renamesToDroppedName(operations)) return undefined;
  const listed = await inspection.listCollections(new ListCollectionsCommand());
  const exists = (collection: string) => listed.some(({ name }) => name === collection);
  const found = new PendingCollections(operations, exists).endangeredDrop();
  if (found === undefined) return undefined;

  const { failing, renames } = found;
  const { from, to: name } = renames[0];
  const migrationAt = (index: number) =>
    migrationNameOf(migrations.find(({ start, end }) => start <= index && index < end));
  const dropping = migrationAt(found.operation);
  const renaming = migrationAt(failing.operation);
  if (dropping === undefined || renaming === undefined) return undefined;
  if (!exists(name) && failing !== renames[0]) return undefined;

  const missing = `Migration ${JSON.stringify(renaming)} is still to rename collection ${failing.from} to ${failing.to}, but the database has no ${failing.from}, and nothing before that can make one.`;
  const { summary, why } = exists(name)
    ? {
        summary: `Nothing was dropped: migration ${JSON.stringify(dropping)} would drop collection ${name}, which may hold the documents of collection ${from}`,
        why: `${missing} ${dropping === renaming ? sameMigrationText(name, from, renames) : earlierMigrationText(name, from)} Only if you have looked at ${name} and it does not hold the documents that were in ${from}: restore ${failing.from}, or create it empty if it held nothing, and run the command again, which then drops ${name}.`,
      }
    : {
        summary: `Nothing was dropped: collections ${from} and ${name} are both missing, and their documents may be gone`,
        why: `${missing} An earlier db migrate may have renamed it, and a later one may have dropped it under the name ${name}, as can happen after a stop of Prisma 8.0.1. Look for ${from} in a backup made before the first db migrate that stopped. Do not run db sign or db update. If a db migrate has stopped on this database, follow ${UPGRADE_SECTION}, which says what to restore. Otherwise restore ${from} and run the command again. Only if you know that ${from} held nothing, create it empty instead.`,
      };
  return migrationRunnerFailure('MIGRATION.PRECHECK_FAILED', summary, {
    why,
    meta: {
      operationId: operations[found.operation]?.id,
      droppedCollection: name,
      renamedCollection: from,
      droppingMigration: dropping,
      renamingMigration: renaming,
    },
  });
}

function earlierMigrationText(name: string, from: string): string {
  return `An earlier db migrate may have done so already and then stopped, without recording the migrations it had finished, as Prisma 8.0.1 did. Then ${name} holds the documents that were in ${from}. Do not drop ${name}, and do not run db sign or db update. Follow ${UPGRADE_SECTION}: it says how to see where the documents are, and how to correct the contract signature.`;
}

function sameMigrationText(name: string, from: string, renames: readonly Rename[]): string {
  const back = [...renames]
    .reverse()
    .map(
      (rename) =>
        `db.getCollection(${JSON.stringify(rename.to)}).renameCollection(${JSON.stringify(rename.from)})`,
    )
    .join(', then ');
  return `An earlier db migrate may have stopped in this migration after the rename. Its drop has no check, so it would run again. If db migrate of Prisma 8.0.1 stopped on this database, first follow ${UPGRADE_SECTION}. Otherwise look at ${name}. If it holds the documents that were in ${from}, rename it back in mongosh with ${back}, then run the command again.`;
}
