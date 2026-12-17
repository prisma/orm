import type { Envelope, PresentedResult } from '@prisma/cli-engine';

/** The warnings an `orm init` run reported, as the summaries of its `CLI.INIT_WARNING` diagnostics. */
export function initWarnings(run: {
  readonly presented: PresentedResult<unknown> | undefined;
  readonly envelope: Envelope | undefined;
}): readonly string[] {
  const diagnostics = run.presented?.diagnostics ?? run.envelope?.diagnostics ?? [];
  return diagnostics
    .filter((diagnostic) => diagnostic.code === 'CLI.INIT_WARNING')
    .map((diagnostic) => diagnostic.summary);
}
