import type { Hstore } from './hstore-value';

const quoted = (text: string) => `"${text.replace(/["\\]/g, '\\$&')}"`;

export function formatHstore(value: Hstore): string {
  return Object.entries(value)
    .map(([key, entry]) => `${quoted(key)}=>${entry === null ? 'NULL' : quoted(entry)}`)
    .join(', ');
}

/**
 * Reads the quoted text that starts at `start`. It steps through the characters in a loop: a regular expression that repeats a group overflows the stack on a value of a few megabytes.
 */
function quotedAt(text: string, start: number): { value: string; end: number } | undefined {
  if (text[start] !== '"') return undefined;
  let escaped = false;
  for (let at = start + 1; at < text.length; at++) {
    if (text[at] === '\\') {
      escaped = true;
      at++;
    } else if (text[at] === '"') {
      const body = text.slice(start + 1, at);
      return { value: escaped ? body.replace(/\\(.)/gs, '$1') : body, end: at + 1 };
    }
  }
  return undefined;
}

/** The text `hstore_out` prints: pairs of a quoted key and a quoted value or a bare `NULL`, separated by `, `. `Object.fromEntries` defines a `__proto__` key as an own property instead of setting the prototype. */
export function parseHstore(text: string): Hstore | undefined {
  const entries: [string, string | null][] = [];
  let at = 0;
  while (at < text.length) {
    if (entries.length > 0) {
      if (!text.startsWith(', ', at)) return undefined;
      at += 2;
    }
    const key = quotedAt(text, at);
    if (key === undefined || !text.startsWith('=>', key.end)) return undefined;
    at = key.end + 2;
    if (text.startsWith('NULL', at)) {
      entries.push([key.value, null]);
      at += 4;
    } else {
      const value = quotedAt(text, at);
      if (value === undefined) return undefined;
      entries.push([key.value, value.value]);
      at = value.end;
    }
  }
  return Object.fromEntries(entries);
}
