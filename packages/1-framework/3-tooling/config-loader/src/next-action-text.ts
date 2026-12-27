import type { NextAction } from '@internal/utils/structured-error';

/** A next action as text for a person, `<label>: <command or url>` as the command line prints it, with `prisma` for `{bin}`. */
export function nextActionText({ label, command, url }: NextAction): string {
  const target = command ?? url;
  const text = target === undefined || target === label ? label : `${label}: ${target}`;
  return text.replaceAll('{bin}', 'prisma');
}
