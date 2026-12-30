/**
 * The registry shows only the `@prisma/orm-postgres-contrib` README, so each module's `## Using <module>` section there repeats the user-facing sections of the module's own README. This keeps the two copies equal for every module the shell publishes.
 *
 * Setup that is the same for every module (where the extension can go, the config and runtime entrypoints) appears once in the contrib README. A module README keeps its own copy between `<!-- shared setup -->` and `<!-- /shared setup -->`, which the comparison leaves out.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { publicShells } from '../src/shells';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const readme = (dir: string) => readFileSync(join(repoRoot, dir, 'README.md'), 'utf8');

const sectionsBeforeUsage = new Set(['Overview', 'Responsibilities']);
const sectionsForContributors = new Set(['Capabilities', 'References']);

/** The module README's sections a user needs, with headings one level deeper, as the contrib README nests them. */
function moduleUsage(text: string, module: string): string {
  return text
    .replace(/<!-- shared setup -->[\s\S]*?<!-- \/shared setup -->\n*/g, '')
    .split(/^(?=## )/m)
    .slice(1)
    .filter((section) => {
      const title = section.slice(3, section.indexOf('\n'));
      return !sectionsBeforeUsage.has(title) && !sectionsForContributors.has(title);
    })
    .join('')
    .replace(/^(#{2,}) /gm, '#$1 ')
    .replace('### What this package does not cover', `### What the ${module} pack does not cover`)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** The contrib README's `## Using <module>` section, without its heading and the introduction above its first subsection. */
function contribUsage(text: string, module: string): string {
  const start = text.indexOf(`## Using ${module}\n`);
  if (start < 0) return '';
  const rest = text.slice(start + 1);
  const end = rest.search(/^## /m);
  const section = end < 0 ? rest : rest.slice(0, end);
  const firstSubsection = section.search(/^### /m);
  return firstSubsection < 0 ? '' : section.slice(firstSubsection).trim();
}

describe('the @prisma/orm-postgres-contrib README', () => {
  const contrib = publicShells.get('@prisma/orm-postgres-contrib');
  if (contrib === undefined) throw new Error('the contrib shell is defined');
  const contribReadme = readme(contrib.dir);

  for (const pkg of contrib.packages) {
    it(`repeats the module README of ${pkg.entry} in its "Using ${pkg.entry}" section`, () => {
      expect(contribUsage(contribReadme, pkg.entry)).toBe(moduleUsage(readme(pkg.dir), pkg.entry));
    });
  }
});
