import type { Hstore } from './hstore-value';

const quoted = (text: string) => `"${text.replace(/["\\]/g, '\\$&')}"`;

export function formatHstore(value: Hstore): string {
  return Object.entries(value)
    .map(([key, entry]) => `${quoted(key)}=>${entry === null ? 'NULL' : quoted(entry)}`)
    .join(', ');
}

/** One pair as `hstore_out` prints it: a quoted key, then a quoted value or a bare `NULL`. */
const PAIR = /"((?:[^"\\]|\\.)*)"=>(?:NULL|"((?:[^"\\]|\\.)*)")(?:, (?=")|$)/sy;

const unescaped = (text: string) => text.replace(/\\(.)/gs, '$1');

/** `Object.fromEntries` defines a `__proto__` key as an own property instead of setting the prototype. */
export function parseHstore(text: string): Hstore | undefined {
  const entries: [string, string | null][] = [];
  let end = 0;
  PAIR.lastIndex = 0;
  while (end < text.length) {
    const pair = PAIR.exec(text);
    if (pair === null) return undefined;
    const [, key = '', value] = pair;
    entries.push([unescaped(key), value === undefined ? null : unescaped(value)]);
    end = PAIR.lastIndex;
  }
  return Object.fromEntries(entries);
}
