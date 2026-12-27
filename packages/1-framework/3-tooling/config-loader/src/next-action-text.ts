/**
 * Each next action of an error as text for a person, `<label>: <command or url>` as the command line prints it, with `prisma` for `{bin}`. Several `commands` are joined with `&&`; the command line prints none of them.
 *
 * An extension written in JavaScript can pass no list at all, or a list with malformed actions, such as one without a label. This shows the texts that are there and leaves out the rest, because an exception from here would replace the error that is being reported.
 */
export function nextActionTexts(nextActions: unknown): readonly string[] {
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
