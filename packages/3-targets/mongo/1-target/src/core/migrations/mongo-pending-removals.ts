import {
  type AnyMongoMigrationOperation,
  DropCollectionCommand,
  isMongoDmlOperation,
} from '@internal/mongo-query-ast/control';
import {
  AggregateCommand,
  type AnyMongoCommand,
  DeleteManyCommand,
  DeleteOneCommand,
  MongoLimitStage,
  MongoMatchStage,
  RawAggregateCommand,
  RawDeleteManyCommand,
  RawDeleteOneCommand,
} from '@internal/mongo-query-ast/execution';
import { ifDefined } from '@internal/utils/defined';
import { removesDocumentsOf } from './mongo-copy-target';

/** The collections of `sources` that operations are still to remove documents of although nothing is left that they would remove, each as `removalKey` writes it. */
export type FinishedRemovals = ReadonlySet<string>;

export const removalKey = (position: number, source: string) => `${position} ${source}`;

/** A read that finds a document of `source` that `command` would remove, if there is one. */
function findRemoved(command: unknown, source: string): AnyMongoCommand {
  if (command instanceof RawDeleteManyCommand || command instanceof RawDeleteOneCommand) {
    const collation = command instanceof RawDeleteManyCommand ? command.collation : undefined;
    return new RawAggregateCommand(source, [{ $match: command.filter }, { $limit: 1 }], {
      ...ifDefined('collation', collation),
    });
  }
  if (command instanceof DeleteManyCommand || command instanceof DeleteOneCommand) {
    return new AggregateCommand(source, [
      new MongoMatchStage(command.filter),
      new MongoLimitStage(1),
    ]);
  }
  return new RawAggregateCommand(source, [{ $limit: 1 }]);
}

/** Which removals of documents of `sources` among `operations` have nothing left to remove. `finds` runs a read, and says whether it returned a document; one that fails counts as one that did. */
export async function finishedRemovals(
  operations: readonly AnyMongoMigrationOperation[],
  sources: ReadonlySet<string>,
  database: string | undefined,
  finds: (command: AnyMongoCommand) => Promise<boolean>,
): Promise<FinishedRemovals> {
  const done = new Set<string>();
  for (const [position, operation] of operations.entries()) {
    const commands: readonly unknown[] = isMongoDmlOperation(operation)
      ? operation.run.map(({ command }) => command)
      : operation.execute.map(({ command }) => command);
    for (const source of sources) {
      const removals = commands.filter(
        (command) =>
          (command instanceof DropCollectionCommand && command.collection === source) ||
          removesDocumentsOf(command, source, database),
      );
      if (removals.length === 0) continue;
      const found = await Promise.all(
        removals.map((command) => finds(findRemoved(command, source)).catch(() => true)),
      );
      if (!found.includes(true)) done.add(removalKey(position, source));
    }
  }
  return done;
}
