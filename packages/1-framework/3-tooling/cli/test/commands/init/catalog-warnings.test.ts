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

  it('warns when what init asks for is not an exact version, since it cannot tell', () => {
    workspaceFile(['catalogMode: prefer', 'catalog:', '  "@prisma/client": ^7.10.0']);

    const [warning] = buildCatalogWarnings(workspace, ['@prisma/client@7']);

    expect(warning).toContain('@prisma/client: ^7.10.0');
  });

  it.each(['>=1 <2', 'workspace:*'])(
    'counts a catalog range it cannot judge, %s, as admitting the version',
    (range) => {
      workspaceFile(['catalogMode: prefer', 'catalog:', `  left-pad: '${range}'`]);

      const [warning] = buildCatalogWarnings(workspace, ['left-pad@1.3.0']);

      expect(warning).toContain(`left-pad: ${range}`);
    },
  );

  it.each(['catalogMode: "prefer"', '"catalogMode": prefer', "'catalogMode': 'strict'"])(
    'reads a quoted catalogMode setting: %s',
    (setting) => {
      workspaceFile([setting, ...CATALOG]);

      expect(buildCatalogWarnings(workspace, ASKED)).toHaveLength(1);
    },
  );

  it('tells the user to replace the catalog: references pnpm saved', () => {
    workspaceFile(['catalogMode: prefer', ...CATALOG]);

    const [warning] = buildCatalogWarnings(workspace, ASKED);

    expect(warning).toContain('replace each `catalog:` reference');
    expect(warning).not.toContain('set catalogMode to manual, then');
  });
});
