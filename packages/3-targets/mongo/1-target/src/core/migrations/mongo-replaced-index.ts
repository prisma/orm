import { defaultMongoIndexName } from '@internal/mongo-contract';
import {
  type AnyMongoDdlCommand,
  type AnyMongoMigrationOperation,
  CreateIndexCommand,
  DropIndexCommand,
  isMongoDmlOperation,
  ListIndexesCommand,
  type MongoFilterExpr,
  type MongoMigrationCheck,
  type MongoMigrationPlanOperation,
  RenameCollectionCommand,
} from '@internal/mongo-query-ast/control';

/** The checks that decide whether the index a `dropIndex` names has been replaced already. */
export interface IndexReplacement {
  /** The checks of the drop that look for its index with the old definition. */
  readonly oldIndex: readonly MongoMigrationCheck[];
  /** The other prechecks of the drop, which the author of the migration has added. */
  readonly added: readonly MongoMigrationCheck[];
  /** The postchecks of the `createIndex` that gives the name to the new index. */
  readonly newIndex: readonly MongoMigrationCheck[];
}

export function indexNameOf(command: CreateIndexCommand): string {
  return command.name ?? defaultMongoIndexName(command.keys);
}

function onlyCommand({ execute }: MongoMigrationPlanOperation): AnyMongoDdlCommand | undefined {
  return execute.length === 1 ? execute[0]?.command : undefined;
}

function requiresName(filter: MongoFilterExpr, name: string): boolean {
  if (filter.kind === 'and') return filter.exprs.some((part) => requiresName(part, name));
  return (
    filter.kind === 'field' &&
    filter.field === 'name' &&
    filter.op === '$eq' &&
    filter.value === name
  );
}

/** Whether `check` asks that `collection` has an index called `name`. */
function looksForIndex(
  { source, filter, expect }: MongoMigrationCheck,
  { collection, name }: DropIndexCommand,
): boolean {
  return (
    expect === 'exists' &&
    source instanceof ListIndexesCommand &&
    source.collection === collection &&
    requiresName(filter, name)
  );
}

/** Whether `command` can change which index has the name that `drop` frees. */
function touchesName(command: AnyMongoDdlCommand, drop: DropIndexCommand): boolean {
  if (command instanceof RenameCollectionCommand) {
    return command.collection === drop.collection || command.to === drop.collection;
  }
  if (command.collection !== drop.collection || command.kind === 'collMod') return false;
  if (command instanceof CreateIndexCommand) return indexNameOf(command) === drop.name;
  return !(command instanceof DropIndexCommand) || command.name === drop.name;
}

/** The checks for `operation`, if it only drops an index and the next of the `later` operations of its migration that touches this name only creates an index with it. */
export function indexReplacementOf(
  operation: MongoMigrationPlanOperation,
  later: readonly AnyMongoMigrationOperation[],
): IndexReplacement | undefined {
  const drop = onlyCommand(operation);
  if (!(drop instanceof DropIndexCommand) || operation.postcheck.length === 0) return undefined;
  const next = later.find(
    (candidate): candidate is MongoMigrationPlanOperation =>
      !isMongoDmlOperation(candidate) &&
      candidate.execute.some(({ command }) => touchesName(command, drop)),
  );
  if (next === undefined || !(onlyCommand(next) instanceof CreateIndexCommand)) return undefined;
  const oldIndex = operation.precheck.filter((check) => looksForIndex(check, drop));
  if (oldIndex.length === 0 || !next.postcheck.some((check) => looksForIndex(check, drop))) {
    return undefined;
  }
  return {
    oldIndex,
    added: operation.precheck.filter((check) => !oldIndex.includes(check)),
    newIndex: next.postcheck,
  };
}
