/** What the option `removeConditions` takes, as a refusal says it after "is not" or "must be". */
export const CONDITIONS_TEXT =
  "an object that gives each condition with the value it has in the database, such as { $expr: { $ne: ['$name', 'root'] } }";

/** Whether a value is a plain object, and so neither a list of names nor a BSON value. */
export function isConditions(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
