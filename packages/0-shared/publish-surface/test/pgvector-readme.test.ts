/**
 * An application has only the README of `@prisma/orm-extension-pgvector`, so it repeats the user-facing sections of the pgvector package's own README. This keeps the two copies equal.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'pathe';
import { describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const readme = (dir: string) => readFileSync(join(repoRoot, dir, 'README.md'), 'utf8');

/** The `## ` sections of a README, without the ones named. */
function sectionsWithout(text: string, left: ReadonlySet<string>): string {
  return text
    .split(/^(?=## )/m)
    .slice(1)
    .filter((section) => !left.has(section.slice(3, section.indexOf('\n'))))
    .join('')
    .trim();
}

describe('the @prisma/orm-extension-pgvector README', () => {
  it('repeats the user-facing sections of the pgvector package README', () => {
    const published = sectionsWithout(
      readme('packages/9-public/@prisma/orm-extension-pgvector'),
      new Set(['Entrypoints']),
    );
    const own = sectionsWithout(
      readme('packages/3-extensions/pgvector'),
      new Set(['Overview', 'Responsibilities', 'Capabilities', 'References', 'Contributing']),
    );

    expect(published).toContain('## Operations');
    expect(published).toBe(own);
  });
});
