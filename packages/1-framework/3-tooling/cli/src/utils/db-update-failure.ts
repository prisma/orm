import type { MigrationRunnerFailure } from '@internal/framework-components/control';
import type { MigrationPlanArguments } from '../control-api/operations/plan-arguments';
import { statementFlag } from '../control-api/statements/statement-flag';
import type { RunnerFailureFacts } from '../control-api/types';
import type { CliStructuredError } from './cli-errors';
import { chooseAction, editFileAction } from './next-actions';
import { type CliInvocation, cliCommand, dbUpdateRerun } from './printed-command';
import type { RunnerAdvice } from './runner-advice';
import {
  blockingObjectsAdvice,
  dbUpdateFailedTypeChangeAdvice,
  dbUpdateRowsFailingCheckAdvice,
  dbUpdateRowsHoldingValueAdvice,
  dbUpdateRowsWithoutValueAdvice,
  refusedForDatabaseCapabilities,
} from './runner-failure-advice';
import { runnerFailureError } from './runner-failure-error';
import { schemaCheckIssues } from './schema-check-issues';

/**
 * A failed `db update` apply as the CLI reports it. `migrationPlan` is the `--from` and `--to` of a
 * `migration plan` that takes this database where the run was going.
 */
export function dbUpdateRunnerFailureError(
  failure: MigrationRunnerFailure,
  facts: RunnerFailureFacts,
  context: {
    readonly migrationPlan: MigrationPlanArguments;
    readonly invocation: CliInvocation;
  },
): CliStructuredError {
  const { migrationPlan, invocation } = context;
  const update = dbUpdateRerun(invocation);
  const { blockingObjects } = failure.meta;
  const advice = refusedForDatabaseCapabilities(failure)
    ? []
    : blockingObjects !== undefined
      ? [
          ...keepValuesAdvice(facts.keepValuesRename, invocation),
          ...blockingObjectsAdvice(blockingObjects, update),
        ]
      : facts.failedTypeChange !== undefined
        ? dbUpdateFailedTypeChangeAdvice(facts.failedTypeChange, migrationPlan, invocation)
        : facts.rowsWithoutValue !== undefined
          ? dbUpdateRowsWithoutValueAdvice(facts.rowsWithoutValue, migrationPlan, invocation)
          : facts.rowsHoldingValue !== undefined
            ? dbUpdateRowsHoldingValueAdvice(facts.rowsHoldingValue, migrationPlan, invocation)
            : facts.rowsFailingCheck !== undefined
              ? dbUpdateRowsFailingCheckAdvice(facts.rowsFailingCheck, migrationPlan, invocation)
              : schemaCheckIssues(failure) !== undefined
                ? [
                    editFileAction(
                      `Change the contract source to resolve the issues listed, re-run \`${cliCommand(invocation, 'contract emit')}\`, then re-run \`${update}\``,
                    ),
                  ]
                : [chooseAction(`Resolve the cause the failure names, then re-run \`${update}\``)];
  return runnerFailureError(failure, advice);
}

/** The re-run that keeps a removed field's values under the new field, with the rename in place of the delete. */
function keepValuesAdvice(
  keep: RunnerFailureFacts['keepValuesRename'],
  invocation: CliInvocation,
): RunnerAdvice {
  if (keep === undefined) return [];
  const deleted = statementFlag({ verb: 'delete', text: keep.deleted });
  const renamed = statementFlag({ verb: 'rename', text: keep.rename });
  const statements = invocation.statementArgs ?? [];
  const rerun = dbUpdateRerun(
    invocation,
    statements.includes(deleted)
      ? statements.map((flag) => (flag === deleted ? renamed : flag))
      : [renamed, ...statements],
  );
  return [
    chooseAction(
      `To keep the removed field's values under the new field instead, re-run \`${rerun}\``,
    ),
  ];
}
