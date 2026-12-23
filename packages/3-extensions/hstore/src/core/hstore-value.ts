export type Hstore = Record<string, string | null>;

export function isHstore(value: unknown): value is Hstore {
  if (value === null || typeof value !== 'object') return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== null && Object.getPrototypeOf(prototype) !== null) return false;
  return Object.values(value).every((entry) => entry === null || typeof entry === 'string');
}
