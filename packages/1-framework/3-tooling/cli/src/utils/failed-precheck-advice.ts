import { SIGN_REFUSED } from '../control-api/operations/plan-arguments';
import type { FailedPrecheckReport } from '../control-api/types';
import { chooseAction, runCommandAction } from './next-actions';
import { type CliInvocation, cliCommand, dbMigrateRerun } from './printed-command';
import type { RunnerAdvice } from './runner-advice';

/** The way out of a failed check before an operation of `db migrate`. */
export function migrateFailedPrecheckAdvice(
  report: FailedPrecheckReport,
  invocation: CliInvocation,
  signPermitted: boolean,
): RunnerAdvice {
  if (report.planStartsFromSignature) {
    return [
      chooseAction(
        `The database has drifted from its migration history: it is not in the state the migrations before this one leave. See how it differs from the contract with \`${cliCommand(invocation, 'db verify')}\`, change the database or the migration so they agree, and run \`${dbMigrateRerun(invocation)}\` again`,
      ),
    ];
  }
  const replays = `The database has no contract signature, so \`${cliCommand(invocation, 'db migrate')}\` applies every migration from the first, and the database may already be ahead of this one`;
  if (!signPermitted) return [chooseAction(`${replays}. ${SIGN_REFUSED}`)];
  return [
    runCommandAction(
      `${replays}. If its schema already matches the contract, adopt it instead, which signs the database`,
      cliCommand(invocation, 'db sign'),
    ),
  ];
}

/** The way out of a failed check before an operation of `db init`. */
export function dbInitFailedPrecheckAdvice(invocation: CliInvocation): RunnerAdvice {
  return [
    runCommandAction(
      `The database already holds part of the schema \`${cliCommand(invocation, 'db init')}\` would create. If its schema already matches the contract, adopt it instead, which signs the database`,
      cliCommand(invocation, 'db sign'),
    ),
  ];
}
