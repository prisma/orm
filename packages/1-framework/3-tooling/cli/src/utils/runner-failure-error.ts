import { APP_SPACE_ID, type MigrationRunnerFailure } from '@internal/framework-components/control';
import { ifDefined } from '@internal/utils/defined';
import { docsUrlFor } from '@internal/utils/structured-error';
import type { RunnerFailureFacts } from '../control-api/types';
import { ActionableCliError, type CliStructuredError } from './cli-errors';
import { adviceText, type RunnerAdvice } from './runner-advice';

const NOTHING_CHANGED = 'The failed apply changed nothing.';

function asSentence(text: string): string {
  const trimmed = text.trimEnd();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/** The runner's outcome covers only its own apply, so after the command updated the Prisma contract space, "changed nothing" becomes "only the records Prisma keeps for itself in this database were brought up to date". */
function outcomeAfterPrismaContractSpace(why: string | undefined): string {
  if (why === undefined)
    return 'The records Prisma keeps for itself in this database were brought up to date.';
  const sentence = asSentence(why);
  return sentence.endsWith(NOTHING_CHANGED)
    ? `${sentence.slice(0, -NOTHING_CHANGED.length)}Only the records Prisma keeps for itself in this database were brought up to date.`
    : `${sentence} The records Prisma keeps for itself in this database were also brought up to date.`;
}

/** The runner's why, naming the contract space the apply stopped in when it is not the application's own, and saying what changed when the command updated the Prisma contract space first. */
function whyOf(
  failure: MigrationRunnerFailure,
  prismaContractSpaceApplied: boolean,
): string | undefined {
  const { failingSpace } = failure.meta;
  const outcome = prismaContractSpaceApplied
    ? outcomeAfterPrismaContractSpace(failure.why)
    : failure.why;
  const sentences = [
    ...(outcome === undefined ? [] : [outcome]),
    ...(failingSpace === undefined || failingSpace === APP_SPACE_ID
      ? []
      : [`The apply stopped in contract space "${failingSpace}".`]),
  ];
  return sentences.length === 0 ? undefined : sentences.join(' ');
}

/**
 * A runner failure as the CLI reports it: the runner's code, message, why and meta, and the failure
 * itself as `cause`, with the CLI's advice: each way out as a next action, and all of them as `fix`
 * prose, which `adviceProse` writes. With no advice there is no `fix`. A failure that has next actions of its own keeps them and
 * its `fix`, and gets no advice, unless `keepOwnSteps` is `false`. When the apply stopped in a space other than the application's, the why names it. When `facts.prismaContractSpaceApplied`, the command updated the Prisma contract space before the apply: the why says that was the only change, and the meta records it as `prismaContractSpaceApplied: true`.
 */
export function runnerFailureError(
  failure: MigrationRunnerFailure,
  advice: RunnerAdvice,
  facts: Pick<RunnerFailureFacts, 'prismaContractSpaceApplied'> = {},
  {
    keepOwnSteps = true,
    adviceProse = adviceText,
  }: {
    readonly keepOwnSteps?: boolean;
    readonly adviceProse?: (advice: RunnerAdvice) => string;
  } = {},
): CliStructuredError {
  const prismaContractSpaceApplied = facts.prismaContractSpaceApplied === true;
  const own = keepOwnSteps ? failure.nextActions : undefined;
  const nextActions = own ?? advice;
  const fix =
    own !== undefined ? failure.fix : advice.length === 0 ? undefined : adviceProse(advice);
  return new ActionableCliError(failure.code, failure.message, {
    ...ifDefined('why', whyOf(failure, prismaContractSpaceApplied)),
    ...ifDefined('fix', fix),
    nextActions,
    meta: prismaContractSpaceApplied
      ? { ...failure.meta, prismaContractSpaceApplied }
      : failure.meta,
    docsUrl: docsUrlFor(failure.code),
    cause: failure,
  });
}
