import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addExtensionSpace,
  buildProject,
  C1,
  drawingLines,
  EXT_C1,
  harness,
  mocks,
  ormConfig,
  pgvectorExtension,
  removeMigrateShowProjects,
  resetMigrateShowMocks,
} from './fixtures/migrate-show-project';

afterEach(removeMigrateShowProjects);
beforeEach(resetMigrateShowMocks);

describe('migrate --dry-run with extension spaces', () => {
  it('orders extension migrations before app migrations, matching the runner', async () => {
    const cwd = await buildProject();
    await addExtensionSpace(cwd);

    const run = await harness(ormConfig(cwd, { extensions: [pgvectorExtension()] })).run(
      ['db', 'migrate', '--dry-run', '--json'],
      { cwd },
    );
    const document = run.presented?.data as {
      migrations: ReadonlyArray<{ spaceId: string }>;
    };

    expect(run.exitCode).toBe(0);
    expect(document.migrations.map((migration) => migration.spaceId)).toEqual([
      'pgvector',
      'app',
      'app',
    ]);
  });

  it.each([{ argv: [] }, { argv: ['--to', '@db'] }])(
    'labels @db in each tree, at the signature the plan starts from: $argv',
    async ({ argv }) => {
      const cwd = await buildProject();
      await addExtensionSpace(cwd);
      mocks.readAllSignatures.mockResolvedValue(
        new Map([
          ['app', { storageHash: C1, invariants: [], meta: {} }],
          ['pgvector', { storageHash: EXT_C1, invariants: [], meta: {} }],
        ]),
      );

      const run = await harness(ormConfig(cwd, { extensions: [pgvectorExtension()] })).run(
        ['db', 'migrate', '--dry-run', ...argv],
        { cwd, isTty: { stdout: true } },
      );
      const graph = run.presented?.presentation.human.find((block) => block.kind === 'drawing');
      const lines = drawingLines(graph === undefined ? [] : [graph]);
      const extensionStart = lines.indexOf('pgvector:');
      const appLines = lines.slice(0, extensionStart);
      const extensionLines = lines.slice(extensionStart);

      expect(run.exitCode).toBe(0);
      expect(extensionStart).toBeGreaterThan(0);
      expect(appLines.filter((line) => line.includes('@db'))).toHaveLength(1);
      expect(extensionLines.filter((line) => line.includes('@db'))).toHaveLength(1);
    },
  );
});
