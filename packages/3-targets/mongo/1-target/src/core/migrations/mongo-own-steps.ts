import { APP_SPACE_ID, type MigrationRunnerFailure } from '@internal/framework-components/control';
import { ifDefined } from '@internal/utils/defined';
import {
  docsUrlFor,
  type StructuredError,
  structuredError,
} from '@internal/utils/structured-error';

const NOTHING_CHANGED = 'The failed apply changed nothing.';

/**
 * The error to throw for a failure of the space `failingSpace` that carries steps of its own, or `undefined` for one that carries none.
 *
 * The CLI gives a failure that the runner returns the CLI's own advice in place of the failure's, and reports a structured error that is thrown with the steps it carries. So a failure for which the CLI's advice would be wrong is thrown. The command may have brought Prisma's own collections up to date before the apply, which the CLI adds to a returned failure and the runner doesn't know, so the error says only that the project's collections are as they were.
 */
export function errorWithOwnSteps(
  failure: MigrationRunnerFailure,
  failingSpace: string,
): StructuredError | undefined {
  const { why = '', fix, nextActions } = failure;
  if (nextActions === undefined) return undefined;
  const outcome = why.endsWith(NOTHING_CHANGED)
    ? `${why.slice(0, -NOTHING_CHANGED.length)}The failed apply changed none of the project's collections.`
    : why;
  return structuredError(failure.code, failure.message, {
    why:
      failingSpace === APP_SPACE_ID
        ? outcome
        : `${outcome} The apply stopped in contract space "${failingSpace}".`,
    ...ifDefined('fix', fix),
    nextActions,
    meta: { ...failure.meta, failingSpace },
    docsUrl: docsUrlFor(failure.code),
    cause: failure,
  });
}
