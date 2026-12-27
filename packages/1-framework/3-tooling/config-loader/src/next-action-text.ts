/**
 * Each next action of an error as text for a person, `<label>: <command or url>` as the command line prints it, with `prisma` for `{bin}`.
 *
 * An extension in JavaScript can pass a value of another type. It must not hide the error that is being reported, so this shows what it can read and leaves out the rest.
 */
export function nextActionTexts(nextActions: unknown): readonly string[] {
  return Array.isArray(nextActions) ? nextActions.flatMap(nextActionText) : [];
}

function nextActionText(action: unknown): readonly string[] {
  if (typeof action === 'string') return [withBinaryName(action)];
  if (typeof action !== 'object' || action === null) return [];
  const read = (field: string): string | undefined => {
    const value: unknown = Reflect.get(action, field);
    return typeof value === 'string' ? value : undefined;
  };
  const label = read('label');
  const target = read('command') ?? read('url');
  if (label === undefined || target === undefined || label === target) {
    const text = label ?? target;
    return text === undefined ? [] : [withBinaryName(text)];
  }
  return [withBinaryName(`${label}: ${target}`)];
}

function withBinaryName(text: string): string {
  return text.replaceAll('{bin}', 'prisma');
}
