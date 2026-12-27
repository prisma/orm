import type { NextAction, StructuredError } from '@internal/utils/structured-error';

/** What an error advises, as text that follows its message in a diagnostic; `undefined` when it advises nothing. */
export function errorAdvice(
  error: Pick<StructuredError, 'fix' | 'nextActions'>,
): string | undefined {
  if (error.fix !== undefined) return error.fix;
  if (error.nextActions === undefined || error.nextActions.length === 0) return undefined;
  return error.nextActions.map(nextActionText).join('; ');
}

/** `nextActionText` of `@internal/config-loader` in this package's own copy, because the two are published in different packages and neither function is public. */
function nextActionText({ label, command, url }: NextAction): string {
  const target = command ?? url;
  const text = target === undefined || target === label ? label : `${label}: ${target}`;
  return text.replaceAll('{bin}', 'prisma');
}
