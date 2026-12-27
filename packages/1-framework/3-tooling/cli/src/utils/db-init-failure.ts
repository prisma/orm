import type {
  MigrationOperationClass,
  MigrationPlannerConflict,
  MigrationRunnerFailure,
} from '@internal/framework-components/control';
import { ifDefined } from '@internal/utils/defined';
import type { NextAction } from '@prisma/cli-engine/protocol';
import { DB_UPDATE_POLICY } from '../control-api/operations/db-update-policy';
import type { MigrationPlanArgument } from '../control-api/operations/plan-arguments';
import type { RunnerFailureFacts } from '../control-api/types';
import type { CliStructuredError } from './cli-errors';
import { ActionableCliError, errorMigrationPlanningFailed } from './cli-errors';
import { dbInitFailedPrecheckAdvice } from './failed-precheck-advice';
import { chooseAction, editFileAction, runCommandAction } from './next-actions';
import { plannerConflictCode } from './planner-conflict-code';
import {
  type CliInvocation,
  cliCommand,
  planAction,
  printedPlan,
  writtenMigrationRunCommand,
} from './printed-command';
import {
  dbInitRowsWithoutValueAdvice,
  refusedForDatabaseCapabilities,
} from './runner-failure-advice';
import { runnerFailureError } from './runner-failure-error';
import { schemaCheckIssues } from './schema-check-issues';
import { whyWithCause } from './why-with-cause';

const DB_INIT_NEEDS_MIGRATION =
  '`db init` applies only additive changes, and `db update` does not apply data operations.';

/** Where the refused `db init` would plan its migration from, and how the CLI was run. */
interface DbInitPlanContext {
  readonly migrationPlanOrigin: MigrationPlanArgument;
  readonly invocation: CliInvocation | undefined;
  /** The target whose planner refused, as the config names it. */
  readonly targetId: string;
}

/**
 * What to do instead of `db init` when its additive-only policy refused operations of the given classes: `db update` when its policy allows all of them, otherwise a planned migration.
 */
function adviceForRefusedClasses(
  refused: ReadonlySet<MigrationOperationClass>,
  context: DbInitPlanContext,
): {
  /** Why `db init` refused, for the error's `why`. */
  readonly cause: string;
  readonly nextActions: readonly NextAction[];
} {
  const allowedByDbUpdate: ReadonlySet<MigrationOperationClass> = new Set(
    DB_UPDATE_POLICY.allowedOperationClasses,
  );
  if (![...refused].every((operationClass) => allowedByDbUpdate.has(operationClass))) {
    const plan = printedPlan(context.invocation, { from: context.migrationPlanOrigin }, []);
    if (plan.kind === 'none') {
      return {
        cause: `${DB_INIT_NEEDS_MIGRATION} No migration can be planned for them.`,
        nextActions: [planAction('Plan a migration', plan)],
      };
    }
    const migrate = cliCommand(context.invocation, 'db migrate');
    return {
      cause: DB_INIT_NEEDS_MIGRATION,
      nextActions: [
        planAction(
          'Since db update does not apply data operations, which a migration can include, plan a migration',
          plan,
        ),
        editFileAction(
          'Then replace each placeholder(...) call in the migration.ts that plan writes, if it has any',
        ),
        runCommandAction(
          'Then run that migration.ts',
          writtenMigrationRunCommand(context.invocation),
        ),
        plan.kind === 'runs'
          ? runCommandAction('Then apply it', migrate)
          : chooseAction(`Then apply it with \`${migrate}\``),
      ],
    };
  }
  return {
    cause: '`db init` applies only additive changes.',
    nextActions: [
      runCommandAction(
        refused.has('destructive')
          ? 'Apply the change with db update, which also applies widening and destructive changes; unless the database permits data loss, it first asks what each operation that would lose data means, and you answer with --delete or --rename'
          : 'Apply the change with db update, which also applies widening changes',
        cliCommand(context.invocation, 'db update'),
      ),
    ],
  };
}

/**
 * `db init`'s planning failure: when its additive-only policy refused operations, it says to use
 * `db update` or a planned migration instead.
 */
export function dbInitPlanningFailedError(
  conflicts: readonly MigrationPlannerConflict[],
  context: DbInitPlanContext,
): CliStructuredError {
  for (const { kind } of conflicts) plannerConflictCode(kind, context.targetId, 'refusal');
  const planningFailed = errorMigrationPlanningFailed({ conflicts });
  const refused = new Set(
    conflicts.flatMap((conflict) =>
      conflict.refusedOperationClass === undefined ? [] : [conflict.refusedOperationClass],
    ),
  );
  if (refused.size === 0) {
    return planningFailed;
  }
  const { cause, nextActions } = adviceForRefusedClasses(refused, context);
  return new ActionableCliError(planningFailed.code, planningFailed.message, {
    why: planningFailed.why === undefined ? cause : whyWithCause(planningFailed.why, cause),
    nextActions,
    ...ifDefined('meta', planningFailed.meta),
    ...ifDefined('docsUrl', planningFailed.docsUrl),
  });
}

/** A failed `db init` apply as the CLI reports it. */
export function dbInitRunnerFailureError(
  failure: MigrationRunnerFailure,
  facts: RunnerFailureFacts,
  invocation: CliInvocation,
): CliStructuredError {
  const rerun = cliCommand(invocation, 'db init', invocation.rerunArgs ?? []);
  const advice = refusedForDatabaseCapabilities(failure)
    ? []
    : failure.code === 'MIGRATION.CONCURRENT_CHANGE'
      ? [runCommandAction(`Run \`${rerun}\` again, which checks the database anew`, rerun)]
      : facts.rowsWithoutValue !== undefined
        ? dbInitRowsWithoutValueAdvice(facts.rowsWithoutValue, invocation)
        : schemaCheckIssues(failure) !== undefined
          ? [
              editFileAction(
                `Change the contract source to resolve the issues listed, re-run \`${cliCommand(invocation, 'contract emit')}\`, then re-run \`${rerun}\``,
              ),
            ]
          : facts.failedPrecheck !== undefined
            ? dbInitFailedPrecheckAdvice(invocation)
            : [
                chooseAction(
                  `Fix the schema mismatch (db init is additive-only), or bring the database to the contract with \`${cliCommand(invocation, 'db update')}\`, which moves the database without a reset, and asks before losing data unless the database permits it`,
                ),
              ];
  return runnerFailureError(failure, advice, facts);
}
