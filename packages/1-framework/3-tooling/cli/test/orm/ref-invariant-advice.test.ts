import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'pathe';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = join(import.meta.dirname, '../../../../../..');
const PACKAGES = join(REPO_ROOT, 'packages');
const SKIPPED_DIRECTORIES = new Set(['node_modules', 'dist', '.turbo', 'coverage']);

/**
 * The files that may name `ref invariant delete`: where the CLI mounts it, the list of result types by command, and the builder of `MIGRATION.UNKNOWN_INVARIANT`, whose advice replaces a misspelt id. Deleting an id a migration provides lets a deploy skip its data change, so no other advice names it.
 */
const NAMING_FILES = [
  'packages/1-framework/3-tooling/cli/src/orm/family.ts',
  'packages/1-framework/3-tooling/cli/src/orm/output/registry.ts',
  'packages/1-framework/3-tooling/migration/src/errors.ts',
];
const COMMAND_DIRECTORY = 'packages/1-framework/3-tooling/cli/src/orm/ref/invariant/';

/** The command as words in advice, or as an argument list such as a next action's `['ref', 'invariant', 'delete']`. */
const NAMES_THE_COMMAND = /invariant delete|['"`]invariant['"`],\s*['"`]delete['"`]/;

function sourceFiles(dir: string, inSrc: boolean): readonly string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (SKIPPED_DIRECTORIES.has(entry.name)) return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path, inSrc || entry.name === 'src');
    return inSrc && /\.(ts|tsx|mts|js|mjs|json|md)$/.test(entry.name) ? [path] : [];
  });
}

describe('advice about deleting a ref invariant', () => {
  it.each([
    'run prisma migration ref invariant delete production x',
    "argv: ['migration', 'ref', 'invariant', 'delete', 'production']",
  ])('recognises the command written as %s', (text) => {
    expect(NAMES_THE_COMMAND.test(text)).toBe(true);
  });

  it('names ref invariant delete only in the command, where the CLI mounts it, and the UNKNOWN_INVARIANT builder', () => {
    const files = sourceFiles(PACKAGES, false).map((path) => relative(REPO_ROOT, path));
    const naming = files.filter((path) =>
      NAMES_THE_COMMAND.test(readFileSync(join(REPO_ROOT, path), 'utf-8')),
    );

    expect(files.length).toBeGreaterThan(500);
    expect(naming.filter((path) => !path.startsWith(COMMAND_DIRECTORY)).sort()).toEqual(
      NAMING_FILES,
    );
  });
});
