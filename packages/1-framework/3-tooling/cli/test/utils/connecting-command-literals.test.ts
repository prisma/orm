import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'pathe';
import { describe, expect, it } from 'vitest';

const SRC = join(import.meta.dirname, '../../src');

const CONNECTING_LITERAL =
  /\{bin\} (?:db (?:init|migrate|schema|sign|update|verify)|contract infer|migration (?:log|status))\b/g;

/** Files that may print a connecting command as a fixed string, with the reason. */
const ALLOWED: Readonly<Record<string, string>> = {
  'orm/family.ts':
    'the redirects from Prisma 7 and retired commands, which the CLI engine prints without a loaded config',
  'orm/ref/policy/presentation.ts':
    'it always prints `--db <url>`, since it compares with a database',
};

function sourceFiles(dir: string): readonly string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith('.ts') ? [path] : [];
  });
}

describe('advice that prints a command which connects to a database', () => {
  it('prints it through cliCommand, so it repeats --config and --db, outside the allowed files', () => {
    const literals = sourceFiles(SRC).flatMap((path) => {
      const file = relative(SRC, path);
      if (Object.hasOwn(ALLOWED, file)) return [];
      return [...readFileSync(path, 'utf8').matchAll(CONNECTING_LITERAL)].map(
        (match) => `${file}: ${match[0]}`,
      );
    });
    expect(literals).toEqual([]);
  });

  it('finds the literals in the allowed files, so the check can fail', () => {
    const allowed = Object.keys(ALLOWED).map(
      (file) => [...readFileSync(join(SRC, file), 'utf8').matchAll(CONNECTING_LITERAL)].length,
    );
    expect(allowed.every((count) => count > 0)).toBe(true);
  });
});
