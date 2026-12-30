import type { NextAction } from '@prisma/cli-engine/protocol';

/** The next actions of an error as one text, a line for each with its command or address, for a test that looks for what they say or leave out. */
export function adviceText(
  error: { readonly nextActions?: readonly NextAction[] | undefined } | undefined,
): string {
  return (error?.nextActions ?? [])
    .map(({ label, command, url }) => [label, command ?? url].filter(Boolean).join(': '))
    .join('\n');
}
