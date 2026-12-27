import type { NextAction, StructuredError } from '@internal/utils/structured-error';

/** What an error advises, as text that follows its message in a diagnostic; `undefined` when it advises nothing. */
export function errorAdvice(
  error: Pick<StructuredError, 'fix' | 'nextActions'>,
): string | undefined {
  if (error.fix !== undefined) return error.fix;
  if (error.nextActions === undefined || error.nextActions.length === 0) return undefined;
  return error.nextActions.map(nextActionText).join('; ');
}

/** A copy of `nextActionText` in `@internal/config-loader`. This package can't import that one, because it is built into a different published package, which doesn't export it. */
function nextActionText({ label, command, url }: NextAction): string {
  const target = command ?? url;
  const text = target === undefined || target === label ? label : `${label}: ${target}`;
  return text.replaceAll('{bin}', 'prisma');
}
