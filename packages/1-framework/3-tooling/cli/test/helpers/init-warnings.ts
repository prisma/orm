import type { Envelope, PresentedResult } from '@prisma/cli-engine';
import { INIT_WARNING_CODES, type InitWarning } from '../../src/orm/init-warnings';

interface InitRun {
  readonly presented: PresentedResult<unknown> | undefined;
  readonly envelope: Envelope | undefined;
}

/** The warning diagnostics an `orm init` run reported, as their codes and summaries. */
export function initWarningDiagnostics(run: InitRun): readonly InitWarning[] {
  const diagnostics = run.presented?.diagnostics ?? run.envelope?.diagnostics ?? [];
  return diagnostics.flatMap((diagnostic) => {
    const code = INIT_WARNING_CODES.find((known) => known === diagnostic.code);
    return code === undefined ? [] : [{ code, summary: diagnostic.summary }];
  });
}

/** The warnings an `orm init` run reported, as the summaries of its warning diagnostics. */
export function initWarnings(run: InitRun): readonly string[] {
  return initWarningDiagnostics(run).map((warning) => warning.summary);
}
