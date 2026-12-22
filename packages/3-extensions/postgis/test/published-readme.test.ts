/**
 * The registry shows only the published package's README, so it repeats the user sections of this package's README. This keeps the two copies equal.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'pathe';
import { describe, expect, it } from 'vitest';

const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const readme = (dir: string) => readFileSync(join(dir, 'README.md'), 'utf8');

const sectionsOnlyHere = new Set(['Capabilities', 'Testing', 'Demo', 'References']);
const sectionsOnlyPublished = new Set(['Entrypoints', 'Responsibilities']);

function userSections(text: string, leaveOut: ReadonlySet<string>): string {
  return text
    .split(/^(?=## )/m)
    .slice(1)
    .filter((section) => !leaveOut.has(section.slice(3, section.indexOf('\n'))))
    .join('')
    .trim();
}

describe('the README of @prisma/orm-extension-postgis', () => {
  it('repeats the user sections of the package README', () => {
    const published = readme(
      join(packageDir, '..', '..', '9-public', '@prisma', 'orm-extension-postgis'),
    );
    const own = userSections(readme(packageDir), sectionsOnlyHere);
    expect(own).toContain('## Operations reference');
    expect(userSections(published, sectionsOnlyPublished)).toBe(own);
  });

  it('links only to its own headings', () => {
    const published = readme(
      join(packageDir, '..', '..', '9-public', '@prisma', 'orm-extension-postgis'),
    );
    const anchors = new Set(
      [...published.matchAll(/^#+ (.+)$/gm)].map(([, heading]) =>
        heading!
          .toLowerCase()
          .replace(/[^a-z0-9 -]/g, '')
          .replace(/ /g, '-'),
      ),
    );
    const linked = [...published.matchAll(/\]\(#([^)]+)\)/g)].map(([, anchor]) => anchor);
    expect(linked.length).toBeGreaterThan(0);
    expect(linked.filter((anchor) => !anchors.has(anchor!))).toEqual([]);
  });
});
