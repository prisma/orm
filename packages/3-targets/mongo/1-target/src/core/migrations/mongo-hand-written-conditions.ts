import type { MongoRunnerDependencies } from '@internal/family-mongo/control-adapter';
import {
  APP_SPACE_ID,
  type DatabasePolicies,
  type MigrationRunnerFailure,
  type MigrationRunnerPerSpaceOptions,
  migrationRunnerFailure,
  withDatabaseUnchanged,
  withFailingSpace,
} from '@internal/framework-components/control';
import {
  isInspectionCheckSource,
  ListCollectionsCommand,
  type MongoMigrationCheck,
  type MongoMigrationPlanOperation,
} from '@internal/mongo-query-ast/control';
import { ifDefined } from '@internal/utils/defined';
import { isStructuredError } from '@internal/utils/structured-error';
import { ListingFilterEvaluator } from './filter-evaluator';
import { newApplyProgress } from './mongo-apply-progress';
import { signatureNotAtPlanStart } from './mongo-apply-records';
import { migrationNameOf, plannedMigrationsOf } from './mongo-planned-migrations';
import { adviceBeforeRepair } from './mongo-recorded-migrations';
import {
  conditionsRemovedByRun,
  type MigrationOperation,
  removedConditionsFailure,
  setsValidator,
} from './mongo-removed-conditions';
import { inspectionMatches, readPlanOperations, runSkips } from './mongo-runner';

type SpaceRun = Pick<MigrationRunnerPerSpaceOptions, 'plan' | 'migrationEdges' | 'executionChecks'>;

function spaceOf({ plan }: SpaceRun): string {
  return plan.spaceId ?? APP_SPACE_ID;
}

/** The operations of a space's plan that belong to migrations on disk. */
function migrationOperationsOf(run: SpaceRun): readonly MigrationOperation[] {
  const space = spaceOf(run);
  const operations = readPlanOperations(run);
  return plannedMigrationsOf(run.plan, run.migrationEdges).flatMap((planned) => {
    const migration = migrationNameOf(planned);
    return migration === undefined
      ? []
      : operations
          .slice(planned.start, planned.end)
          .map((operation) => ({ operation, migration, space }));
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
  const holds = async ({ source, filter, expect }: MongoMigrationCheck): Promise<boolean> => {
    if (!isInspectionCheckSource(source)) return false;
    const matches =
      source instanceof ListCollectionsCommand
        ? collections.some((info) => evaluator.evaluate(filter, info))
        : await inspectionMatches(filter, source, inspectionExecutor);
    return matches === (expect === 'exists');
  };
  try {
    const results = await Promise.all(operation.postcheck.map(holds));
    return results.every((result) => result);
  } catch (error) {
    if (isStructuredError(error)) return false;
    throw error;
  }
}

/**
 * The failure of a run that would remove conditions somebody put in a validator by hand, found before the run's first operation so that nothing is half done. The runner looks again before each operation.
 *
 * A signature that has moved since the run was planned is reported instead, because the plan is then not the one to judge. The run has changed nothing yet, so the advice for a database on which an earlier release stopped comes first, as it does when a check stops the first migration.
 */
export async function handWrittenConditionsFailure(
  deps: MongoRunnerDependencies,
  spaces: readonly SpaceRun[],
  policies: DatabasePolicies | undefined,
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
  if (first === undefined) return undefined;
  const failureWith = (advice: readonly string[]) =>
    removedConditionsFailure([first, ...others], {
      lead: ['The failed apply changed nothing.', ...advice].join(' '),
      rerun: 'Then run the command again.',
      started: false,
    });
  const advice = new Set<string>();
  for (const run of checked) {
    const space = spaceOf(run);
    const progress = {
      ...newApplyProgress(),
      migrations: plannedMigrationsOf(run.plan, run.migrationEdges),
    };
    const signature = await deps.prismaCollectionOps.readSignature(space);
    const moved = signatureNotAtPlanStart(signature, run.plan, progress);
    if (moved !== undefined) return withFailingSpace(withDatabaseUnchanged(moved, true), space);
    progress.startedAt = signature?.storageHash ?? null;
    const lead = adviceBeforeRepair(failureWith([]), progress, space, policies);
    if (lead !== undefined) advice.add(lead);
  }
  const { code, message, why, meta } = failureWith([...advice]);
  return migrationRunnerFailure(code, message, {
    ...ifDefined('why', why),
    meta: { ...meta, databaseUnchanged: true },
  });
}
