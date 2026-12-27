import type { StructuredError } from '@internal/utils/structured-error';

/** What an error advises, as text that follows its message in a diagnostic; `undefined` when it advises nothing. */
export function errorAdvice(
  error: Pick<StructuredError, 'fix' | 'nextActions'>,
): string | undefined {
  if (error.fix !== undefined) return error.fix;
  const texts = nextActionTexts(error.nextActions);
  return texts.length === 0 ? undefined : texts.join('; ');
}

/** A copy of `nextActionTexts` in `@internal/config-loader`. This package can't import that one, because it is built into a different published package, which doesn't export it. */
function nextActionTexts(nextActions: unknown): readonly string[] {
  return Array.isArray(nextActions) ? nextActions.flatMap(nextActionText) : [];
}

function nextActionText(action: unknown): readonly string[] {
  if (typeof action === 'string') return [withBinaryName(action)];
  if (typeof action !== 'object' || action === null) return [];
  const read = (field: string): string | undefined => {
    const value: unknown = Reflect.get(action, field);
    if (Array.isArray(value)) return value.filter((item) => typeof item === 'string').join(' && ');
    return typeof value === 'string' ? value : undefined;
  };
  const label = read('label');
  const target = read('command') ?? (read('commands') || read('url'));
  if (label === undefined || target === undefined || label === target) {
    const text = label ?? target;
    return text === undefined ? [] : [withBinaryName(text)];
  }
  return [withBinaryName(`${label}: ${target}`)];
}

function withBinaryName(text: string): string {
  return text.replaceAll('{bin}', 'prisma');
}
