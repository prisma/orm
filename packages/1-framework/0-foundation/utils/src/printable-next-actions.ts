import type { NextAction } from './structured-error';

/** What Node's `util.inspect` calls, looked up by its registered name, so that this works where `node:util` doesn't exist. */
const INSPECT = Symbol.for('nodejs.util.inspect.custom');

/** `util.inspect` counts levels from the list: 1 is an action, 2 is the `commands` in it. */
const WHOLE_LIST_DEPTH = 2;

/**
 * The list as an error carries it: a copy that a log prints in full, with `prisma` for `{bin}`, also when another error has ours as its `cause`. Node would print the actions there as `[Object]`. The data keeps `{bin}`, and the method that prints is not enumerable, so the copy compares, serializes and clones as a plain list.
 */
export function printableNextActions(nextActions: readonly NextAction[]): readonly NextAction[] {
  const list = [...nextActions];
  Object.defineProperty(list, INSPECT, { value: inspectNextActions });
  return list;
}

function inspectNextActions(
  this: readonly NextAction[],
  _depth: number,
  options: object,
  inspect?: (value: unknown, options: object) => string,
): unknown {
  const printed = this.map(withBinaryName);
  return inspect === undefined
    ? printed
    : inspect(printed, { ...options, depth: WHOLE_LIST_DEPTH });
}

function withBinaryName(action: NextAction): NextAction {
  const { command, commands, reason } = action;
  return {
    ...action,
    label: named(action.label),
    ...(command === undefined ? {} : { command: named(command) }),
    ...(commands === undefined ? {} : { commands: commands.map(named) }),
    ...(reason === undefined ? {} : { reason: named(reason) }),
  };
}

function named(text: string): string {
  return text.replaceAll('{bin}', 'prisma');
}
