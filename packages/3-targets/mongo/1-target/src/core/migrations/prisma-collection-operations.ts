import type { MongoRunnerDependencies } from '@internal/family-mongo/control-adapter';
import {
  APP_SPACE_ID,
  isPrismaContractSpace,
  type MigrationRunnerPerSpaceOptions,
} from '@internal/framework-components/control';
import {
  type AnyMongoMigrationOperation,
  isMongoDmlOperation,
  ListCollectionsCommand,
} from '@internal/mongo-query-ast/control';
import { AggregateCommand, type MongoQueryPlan } from '@internal/mongo-query-ast/execution';
import { ifDefined } from '@internal/utils/defined';
import { ASK_EXTENSION_AUTHOR, correctOrGoAround, mongoTargetError } from '../mongo-target-errors';
import {
  holdsPrismaRecords,
  isPrismaCollection,
  isReservedCollectionName,
  PRISMA_COLLECTION_MARK,
  RELEASE_CANDIDATE_COLLECTION_NAME,
} from '../prisma-collections';
import { migrationPlaceOf } from './mongo-ops-serializer';
import { copyTargetOf, readPlanOperations } from './mongo-runner';

/** The collections that the `$merge` and `$out` stages of a query write into. A stage can name a database. The runner does not know the name of its own, so it takes every named one as this one, and may refuse a copy into another database when Prisma's own collection here has the same name. */
function copyTargetsOf(plan: MongoQueryPlan): readonly string[] {
  const { command } = plan;
  if (command instanceof AggregateCommand) {
    return command.pipeline.flatMap((stage) => {
      if (stage.kind === 'out') return [stage.collection];
      if (stage.kind !== 'merge') return [];
      return [typeof stage.into === 'string' ? stage.into : stage.into.coll];
    });
  }
  const copied = copyTargetOf(plan);
  return copied === undefined ? [] : [copied.collection];
}

/** A plan names its collection twice, and in a hand-written migration the two can differ. The command's is the one that is changed. */
function collectionsOfOperation(operation: AnyMongoMigrationOperation): readonly string[] {
  if (isMongoDmlOperation(operation))
    return operation.run.flatMap((plan) => [
      plan.collection,
      plan.command.collection,
      ...copyTargetsOf(plan),
    ]);
  return operation.execute.flatMap(({ command }) =>
    command.kind === 'renameCollection' ? [command.collection, command.to] : [command.collection],
  );
}

/**
 * Refuses, before any space runs, an operation of a space other than `_prisma` on a collection that a later release added to the database for Prisma's own records. A project that once stored documents under the same name still has migrations that create, change and rename that collection, and would take Prisma's away with them.
 */
export async function ensureNoOperationOnPrismaCollections(
  perSpaceOptions: readonly (Pick<MigrationRunnerPerSpaceOptions, 'plan' | 'migrationEdges'> & {
    readonly space: string;
  })[],
  dependencies: () => Pick<MongoRunnerDependencies, 'inspectionExecutor'>,
): Promise<void> {
  const uses = perSpaceOptions
    .filter(({ space }) => !isPrismaContractSpace(space))
    .flatMap((options) =>
      readPlanOperations(options).flatMap((operation, index) =>
        collectionsOfOperation(operation)
          .filter(isReservedCollectionName)
          .map((collection) => ({ options, operation, index, collection })),
      ),
    );
  if (uses.length === 0) return;
  const listed = await dependencies().inspectionExecutor.listCollections(
    new ListCollectionsCommand(),
  );
  const prismaCollections = new Set(listed.filter(isPrismaCollection).map(({ name }) => name));
  const use = uses.find(({ collection }) => prismaCollections.has(collection));
  if (use === undefined) return;
  const { options, operation, index, collection } = use;
  const { space } = options;
  const { migration } = migrationPlaceOf(index, { migrations: options.migrationEdges });
  const place = migration === undefined ? '' : `In migration "${migration}" of space "${space}": `;
  throw mongoTargetError(
    'MIGRATION.CONTRACT_SPACE_VIOLATION',
    `Op ${operation.id} is on collection "${collection}", in which Prisma keeps its own records in this database.`,
    {
      why: `${place}The op is for a collection of ${space === APP_SPACE_ID ? "the project's" : "the extension's"} own that had this name. In this database, ${
        collection === RELEASE_CANDIDATE_COLLECTION_NAME
          ? 'the collection is the one in which the release candidates of Prisma 8 kept its records'
          : holdsPrismaRecords(collection)
            ? 'the collection is one of those in which every release of Prisma 8 keeps its records'
            : `a later release of Prisma has created the collection for itself, which the property "${PRISMA_COLLECTION_MARK}" in its validator shows`
      }. The op would change Prisma's records. This command has changed none of the project's collections.`,
      ...(space === APP_SPACE_ID
        ? correctOrGoAround(
            'MIGRATION.CONTRACT_SPACE_VIOLATION',
            'give the collection another name in each op',
          )
        : ASK_EXTENSION_AUTHOR),
      meta: {
        spaceId: space,
        collection,
        operationId: operation.id,
        ...ifDefined('dirName', migration),
      },
    },
  );
}
