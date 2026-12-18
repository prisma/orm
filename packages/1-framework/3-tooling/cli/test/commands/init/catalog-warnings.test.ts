import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildCatalogWarnings } from '../../../src/commands/init/catalog-warnings';

let workspace: string;

beforeEach(() => {
  workspace = mkdtempSync(join(tmpdir(), 'orm-init-catalog-'));
});

afterEach(() => {
  rmSync(workspace, { recursive: true, force: true });
});

function workspaceFile(lines: readonly string[]): void {
  writeFileSync(
    join(workspace, 'pnpm-workspace.yaml'),
    `${["packages:\n  - '.'", ...lines].join('\n')}\n`,
    'utf-8',
  );
}

const CATALOG = [
  'catalog:',
  '  prisma: ^8.0.0-rc.40',
  "  '@prisma/orm-postgres': 8.0.0-rc.27",
  '  dotenv: ^16.0.0',
  '  left-pad: 1.3.0',
];

const ASKED = ['prisma@8.0.0-rc.45', '@prisma/orm-postgres@8.0.0-rc.29', 'dotenv', 'left-pad-x'];

describe('buildCatalogWarnings', () => {
  it.each(['prefer', 'strict'])(
    'under catalogMode %s, names each package whose catalog range admits what init asks for, matched by name',
    (mode) => {
      workspaceFile([`catalogMode: ${mode}`, ...CATALOG]);

      const [warning] = buildCatalogWarnings(workspace, ASKED);

      expect(warning).toContain('prisma: ^8.0.0-rc.40');
      expect(warning).toContain('dotenv: ^16.0.0');
      expect(warning).not.toContain('left-pad');
      expect(warning).not.toContain('latest');
    },
  );

  it('leaves out a package whose catalog range does not admit the version init asks for', () => {
    workspaceFile(['catalogMode: prefer', ...CATALOG]);

    const [warning] = buildCatalogWarnings(workspace, ASKED);

    expect(warning).not.toContain('@prisma/orm-postgres');
  });

  it('says nothing under the default catalogMode, where pnpm add installs what it is asked for', () => {
    workspaceFile(CATALOG);

    expect(buildCatalogWarnings(workspace, ASKED)).toEqual([]);
  });
});
