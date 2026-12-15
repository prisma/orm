import { APP_SPACE_ID, type MigrationRunnerFailure } from '@internal/framework-components/control';
import { ifDefined } from '@internal/utils/defined';
import { docsUrlFor } from '@internal/utils/structured-error';
import type { RunnerFailureFacts } from '../control-api/types';
import { ActionableCliError, type CliStructuredError } from './cli-errors';
import { adviceText, type RunnerAdvice } from './runner-advice';

const PRISMA_SPACE_BROUGHT_UP_TO_DATE =
  'Before the apply, Prisma brought the records it keeps for itself in this database up to date, and that change stays.';

function asSentence(text: string): string {
  const trimmed = text.trimEnd();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/** The runner's why, naming the contract space the apply stopped in when it is not the application's own, and saying so when the command brought the Prisma space up to date before the apply: the runner's own outcome covers only its apply. */
function whyOf(failure: MigrationRunnerFailure, prismaSpaceApplied: boolean): string | undefined {
  const { failingSpace } = failure.meta;
  const sentences = [
    ...(failure.why === undefined ? [] : [asSentence(failure.why)]),
    ...(failingSpace === undefined || failingSpace === APP_SPACE_ID
      ? []
      : [`The apply stopped in contract space "${failingSpace}".`]),
    ...(prismaSpaceApplied ? [PRISMA_SPACE_BROUGHT_UP_TO_DATE] : []),
  ];
  return sentences.length === 0 ? undefined : sentences.join(' ');
}

/**
 * A runner failure as the CLI reports it: the runner's code, message, why and meta, and the failure
 * itself as `cause`, with the CLI's advice: each way out as a next action, and all of them as `fix`
 * prose. With no advice there is no `fix`. When the apply stopped in a space other than the application's, the why names it. When `facts.prismaSpaceApplied`, the command brought the Prisma space up to date before the apply: the why says so, and the meta records it as `prismaSpaceApplied: true`.
 */
export function runnerFailureError(
  failure: MigrationRunnerFailure,
  advice: RunnerAdvice,
  facts: Pick<RunnerFailureFacts, 'prismaSpaceApplied'> = {},
): CliStructuredError {
  const prismaSpaceApplied = facts.prismaSpaceApplied === true;
  return new ActionableCliError(failure.code, failure.message, {
    ...ifDefined('why', whyOf(failure, prismaSpaceApplied)),
    ...(advice.length === 0 ? {} : { fix: adviceText(advice) }),
    nextActions: advice,
    meta: prismaSpaceApplied ? { ...failure.meta, prismaSpaceApplied } : failure.meta,
    docsUrl: docsUrlFor(failure.code),
    cause: failure,
  });
}
