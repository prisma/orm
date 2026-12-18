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

describe('buildCatalogWarnings', () => {
  it('matches the packages init asks for at a version, by their names', () => {
    writeFileSync(
      join(workspace, 'pnpm-workspace.yaml'),
      "packages:\n  - '.'\ncatalog:\n  prisma: 8.0.0-rc.40\n  '@prisma/orm-postgres': 8.0.0-rc.27\n  left-pad: 1.3.0\n",
      'utf-8',
    );

    const [warning] = buildCatalogWarnings(workspace, [
      'prisma@8.0.0-rc.45',
      '@prisma/orm-postgres@8.0.0-rc.29',
      'dotenv',
    ]);

    expect(warning).toContain('prisma: 8.0.0-rc.40');
    expect(warning).toContain('@prisma/orm-postgres: 8.0.0-rc.27');
    expect(warning).not.toContain('left-pad');
    expect(warning).not.toContain('latest');
  });
});
