import type { Block } from '@prisma/cli-engine';

/** The text of the last block a human run of `migration status` prints: its one-line answer for people. */
export function statusHeadline(run: {
  readonly presented?: { readonly presentation: { readonly human: readonly Block[] } } | undefined;
}): string | undefined {
  const last = run.presented?.presentation.human.at(-1);
  if (last === undefined || last.kind !== 'summary') return undefined;
  return typeof last.text === 'string' ? last.text : last.text.map((span) => span.text).join('');
}
