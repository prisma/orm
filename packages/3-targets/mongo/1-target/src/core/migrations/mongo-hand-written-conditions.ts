import type { MongoRunnerDependencies } from '@internal/family-mongo/control-adapter';
import {
  APP_SPACE_ID,
  type MigrationRunnerFailure,
  type MigrationRunnerPerSpaceOptions,
} from '@internal/framework-components/control';
import {
  isInspectionCheckSource,
  ListCollectionsCommand,
  type MongoMigrationPlanOperation,
} from '@internal/mongo-query-ast/control';
import { isStructuredError } from '@internal/utils/structured-error';
import { ListingFilterEvaluator } from './filter-evaluator';
import {
  conditionsRemovedByRun,
  type MigrationOperation,
  removedConditionsFailure,
  setsValidator,
} from './mongo-removed-conditions';
import { migrationDirNameAt, readPlanOperations, runSkips } from './mongo-runner';

type SpaceRun = Pick<MigrationRunnerPerSpaceOptions, 'plan' | 'migrationEdges' | 'executionChecks'>;

/** The operations of a space's plan that belong to migrations on disk. */
function migrationOperationsOf(run: SpaceRun): readonly MigrationOperation[] {
  const space = run.plan.spaceId ?? APP_SPACE_ID;
  return readPlanOperations(run).flatMap((operation, index) => {
    const migration = migrationDirNameAt(run.migrationEdges, index);
    return migration === undefined ? [] : [{ operation, migration, space }];
  });
}

/** Whether every after-check of an operation holds. A check that cannot be evaluated does not: the run itself reports it, with the operation's name. */
async function isDone(
  operation: MongoMigrationPlanOperation,
  collections: readonly Readonly<Record<string, unknown>>[],
  { inspectionExecutor }: MongoRunnerDependencies,
): Promise<boolean> {
  if (operation.postcheck.length === 0) return false;
  const evaluator = new ListingFilterEvaluator();
  try {
    for (const { source, filter, expect } of operation.postcheck) {
      if (!isInspectionCheckSource(source)) return false;
      const reported =
        source instanceof ListCollectionsCommand
          ? collections
          : await source.accept(inspectionExecutor);
      if (reported.some((info) => evaluator.evaluate(filter, info)) !== (expect === 'exists')) {
        return false;
      }
    }
    return true;
  } catch (error) {
    if (isStructuredError(error)) return false;
    throw error;
  }
}

/**
 * The failure of a run that would remove conditions somebody put in a validator by hand, found before the run's first operation so that nothing is half done. The runner looks again before each operation.
 */
export async function handWrittenConditionsFailure(
  deps: MongoRunnerDependencies,
  spaces: readonly SpaceRun[],
): Promise<MigrationRunnerFailure | undefined> {
  const checked = spaces.filter(({ executionChecks }) => executionChecks?.prechecks !== false);
  const entries = checked.flatMap(migrationOperationsOf);
  if (!entries.some(({ operation }) => setsValidator(operation))) return undefined;
  const skips = checked.every(({ executionChecks }) => runSkips(executionChecks));
  const [first, ...others] = await conditionsRemovedByRun(
    entries,
    await deps.inspectionExecutor.listCollections(new ListCollectionsCommand()),
    async (operation, collections) => skips && (await isDone(operation, collections, deps)),
  );
  return first === undefined
    ? undefined
    : removedConditionsFailure([first, ...others], {
        rerun: 'Then run the command again.',
        started: false,
      });
}
