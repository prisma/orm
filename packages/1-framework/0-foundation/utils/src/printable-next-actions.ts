import type { NextAction } from './structured-error';

/** What Node's `util.inspect` calls, looked up by its registered name, so that this works where `node:util` doesn't exist. */
const INSPECT = Symbol.for('nodejs.util.inspect.custom');

/** `util.inspect` counts levels from the list: 1 is an action, 2 is the `commands` in it. */
const WHOLE_LIST_DEPTH = 2;

const FIELDS_WITH_BINARY_NAME: ReadonlySet<string> = new Set([
  'label',
  'command',
  'commands',
  'reason',
]);

/**
 * Copies the list and gives the copy its own `util.inspect` output. Without it, Node prints the actions as `[Object]` when the error is the `cause` of another one. The output shows `prisma` for `{bin}`, and the data keeps `{bin}`. The method is not enumerable, so the copy compares, serializes and clones as a plain list.
 *
 * An extension written in JavaScript can pass anything here: no list at all, or a list with malformed actions. This accepts it without throwing, here and when the error is printed, because an exception from here would replace the error that the user needs to see.
 */
export function printableNextActions(nextActions: readonly NextAction[]): readonly NextAction[] {
  if (!Array.isArray(nextActions)) return nextActions;
  const list = [...nextActions];
  Object.defineProperty(list, INSPECT, { value: inspectNextActions });
  return list;
}

function inspectNextActions(
  this: readonly unknown[],
  _depth: number,
  options: object,
  inspect?: (value: unknown, options: object) => string,
): unknown {
  try {
    const printed = this.map(withBinaryName);
    return inspect === undefined
      ? printed
      : inspect(printed, { ...options, depth: WHOLE_LIST_DEPTH });
  } catch {
    return [...this];
  }
}

function withBinaryName(action: unknown): unknown {
  if (typeof action !== 'object' || action === null) return named(action);
  if (Array.isArray(action)) return action;
  return Object.fromEntries(
    Object.entries(action).map(([field, value]) => [
      field,
      FIELDS_WITH_BINARY_NAME.has(field) ? named(value) : value,
    ]),
  );
}

function named(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(named);
  return typeof value === 'string' ? value.replaceAll('{bin}', 'prisma') : value;
}
