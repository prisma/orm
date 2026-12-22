/** A value as an error message shows it. Never throws, whatever an untyped caller passed. */
export function shownValue(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'object') {
    if (value === null) return 'null';
    return Array.isArray(value) ? 'an array' : 'an object';
  }
  if (typeof value === 'function') return 'a function';
  return String(value);
}
