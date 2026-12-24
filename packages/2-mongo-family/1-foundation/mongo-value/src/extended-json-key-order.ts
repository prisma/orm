import { extendedJsonKeyOf } from './extended-json-form';

/** The order in which `toExtendedJson` writes the keys of a value that has several. */
const KEY_ORDER: ReadonlyMap<string, readonly string[]> = new Map([
  ['$binary', ['base64', 'subType']],
  ['$timestamp', ['t', 'i']],
  ['$regularExpression', ['pattern', 'options']],
]);

function inOrder(value: unknown, order: readonly string[]): unknown {
  if (typeof value !== 'object' || value === null) return value;
  const isComplete =
    Object.keys(value).length === order.length && order.every((key) => Object.hasOwn(value, key));
  return isComplete
    ? Object.fromEntries(order.map((key) => [key, Reflect.get(value, key)]))
    : value;
}

/**
 * Stored values with the keys of each value in the order `toExtendedJson` writes them. A contract is written with every key sorted, which turns `{ t, i }` into `{ i, t }`; an ordinary document keeps the order it has.
 */
export function withExtendedJsonKeysInOrder(json: unknown): unknown {
  if (Array.isArray(json)) return json.map(withExtendedJsonKeysInOrder);
  if (typeof json !== 'object' || json === null) return json;
  const key = extendedJsonKeyOf(json);
  const order = key === undefined ? undefined : KEY_ORDER.get(key);
  return Object.fromEntries(
    Object.entries(json).map(([name, entry]) => [
      name,
      order !== undefined && name === key
        ? inOrder(entry, order)
        : withExtendedJsonKeysInOrder(entry),
    ]),
  );
}
