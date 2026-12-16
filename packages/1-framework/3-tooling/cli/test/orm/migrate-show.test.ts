import { rm } from 'node:fs/promises';
import { writeRef } from '@internal/migration-tools/refs';
import { join } from 'pathe';
import stripAnsi from 'strip-ansi';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resultMatchingOutputSchema } from '../helpers/output-schema';
import {
  addExtensionSpace,
  buildProject,
  buildProjectWithoutMigrations,
  C1,
  C2,
  drawingLines,
  EMPTY,
  EXT_C1,
  harness,
  mocks,
  ormConfig,
  pgvectorExtension,
  removeMigrateShowProjects,
  resetMigrateShowMocks,
  UNKNOWN,
  writePkg,
} from './fixtures/migrate-show-project';

afterEach(removeMigrateShowProjects);
beforeEach(resetMigrateShowMocks);

describe('migrate --dry-run', () => {
  it('shows nothing to run when the from-state is already the target', async () => {
    const cwd = await buildProject();

    const run = await harness(ormConfig(cwd)).run(
      ['db', 'migrate', '--dry-run', '--from', C2.slice(7, 13), '--json'],
      { cwd },
    );

    expect(run.exitCode).toBe(0);
    expect(run.presented?.data).toMatchObject({ migrations: [] });
  });

  it('resolves --from and --to given as paths to a migration directory', async () => {
    const cwd = await buildProject();
    const headDir = `migrations/app/20260101_100000_${C2.slice(7, 13)}`;

    const run = await harness(ormConfig(cwd)).run(
      ['db', 'migrate', '--dry-run', '--from', `${headDir}^`, '--to', headDir, '--json'],
      { cwd },
    );

    expect(run.exitCode).toBe(0);
    expect(run.presented?.data).toMatchObject({
      migrations: [expect.objectContaining({ from: C1, to: C2 })],
    });
  });

  it('errors when no path leads from the from-state to the target', async () => {
    const cwd = await buildProject();

    const run = await harness(ormConfig(cwd)).run(
      ['db', 'migrate', '--dry-run', '--from', C2.slice(7, 13), '--to', C1.slice(7, 13), '--json'],
      { cwd },
    );

    expect(run.exitCode).not.toBe(0);
    expect(run.envelope).toMatchObject({ ok: false });
  });

  it('requires a connection when --from is omitted and the live signature must be read', async () => {
    const cwd = await buildProject();

    const run = await harness(ormConfig(cwd, { db: undefined })).run(
      ['db', 'migrate', '--dry-run', '--json'],
      { cwd },
    );

    expect(run.exitCode).not.toBe(0);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: {
        code: 'CONFIG.DB_CONNECTION_REQUIRED',
        why: expect.stringContaining('db migrate --dry-run'),
      },
    });
  });

  it('requires a connection for --from @db and repeats --from @db in the retry', async () => {
    const cwd = await buildProject();

    const run = await harness(ormConfig(cwd, { db: undefined })).run(
      ['db', 'migrate', '--dry-run', '--from', '@db', '--json'],
      { cwd },
    );

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: {
        code: 'CONFIG.DB_CONNECTION_REQUIRED',
        meta: { missingFlags: ['--db'] },
        nextActions: [
          expect.objectContaining({
            label: expect.stringContaining('db migrate --dry-run --from @db --db $DATABASE_URL'),
          }),
        ],
      },
    });
  });

  it('previews a ref target whose invariants ride the ref, not the contract head', async () => {
    const cwd = await buildProject();
    await writeRef(join(cwd, 'migrations', 'app', 'refs'), 'prod', {
      hash: C2,
      invariants: ['inv-a'],
    });
    const appDir = join(cwd, 'migrations', 'app');
    await rm(join(appDir, `20260101_100000_${C1.slice(7, 13)}`), { recursive: true });
    await writePkg(appDir, {
      from: EMPTY,
      to: C1,
      providedInvariants: ['inv-a'],
      createdAt: '2026-01-01T10:00:00.000Z',
    });

    const run = await harness(ormConfig(cwd)).run(
      ['db', 'migrate', '--dry-run', '--from', EMPTY, '--to', 'prod', '--json'],
      { cwd },
    );

    expect(run.exitCode).toBe(0);
    expect(run.presented?.data).toMatchObject({
      migrations: [
        expect.objectContaining({ to: C1 }),
        expect.objectContaining({ from: C1, to: C2 }),
      ],
    });
  });

  describe('the @contract label', () => {
    it('marks the working contract, not the --to target', async () => {
      const cwd = await buildProject();

      const run = await harness(ormConfig(cwd)).run(
        ['db', 'migrate', '--dry-run', '--from', EMPTY, '--to', C1.slice(7, 13)],
        { cwd, isTty: { stdout: true } },
      );
      const lines = drawingLines(run.presented?.presentation.human ?? []);
      const contractLines = lines.filter((line) => line.includes('@contract'));

      expect(run.exitCode).toBe(0);
      expect(contractLines).toHaveLength(1);
      expect(contractLines[0]).toContain(C2.slice(7, 13));
      expect(contractLines[0]).not.toContain(C1.slice(7, 13));
    });

    it('never appears in extension spaces', async () => {
      const cwd = await buildProject();
      await addExtensionSpace(cwd);

      const run = await harness(ormConfig(cwd, { extensions: [pgvectorExtension()] })).run(
        ['db', 'migrate', '--dry-run', '--from', EMPTY],
        { cwd, isTty: { stdout: true } },
      );
      const lines = drawingLines(run.presented?.presentation.human ?? []);

      expect(run.exitCode).toBe(0);
      const contractLines = lines.filter((line) => line.includes('@contract'));
      expect(contractLines).toHaveLength(1);
      expect(contractLines[0]).not.toContain(EXT_C1.slice(7, 13));
    });
  });

  describe('the @db ref', () => {
    it('resolves --to @db to the live signature', async () => {
      const cwd = await buildProject();
      mocks.readAllSignatures.mockResolvedValue(
        new Map([['app', { storageHash: C1, invariants: [], meta: {} }]]),
      );

      const run = await harness(ormConfig(cwd)).run(
        ['db', 'migrate', '--dry-run', '--from', EMPTY, '--to', '@db', '--json'],
        { cwd },
      );

      expect(run.exitCode).toBe(0);
      expect(resultMatchingOutputSchema('db migrate', run.envelope)).toEqual({
        mode: 'plan',
        migrations: [expect.objectContaining({ to: C1 })],
        perSpace: [
          {
            spaceId: 'app',
            kind: 'app',
            operations: [expect.objectContaining({ id: 'table.users' })],
          },
        ],
        pathDecision: expect.objectContaining({
          to: C1,
          selectedPath: [expect.objectContaining({ to: C1, providedInvariants: [] })],
        }),
        advancedRef: { name: 'db', hash: C1 },
      });
    });

    it('shows nothing to run for --to @db when the from-state is the live signature too', async () => {
      const cwd = await buildProject();
      mocks.readAllSignatures.mockResolvedValue(
        new Map([['app', { storageHash: C1, invariants: [], meta: {} }]]),
      );

      const run = await harness(ormConfig(cwd)).run(
        ['db', 'migrate', '--dry-run', '--to', '@db', '--json'],
        { cwd },
      );

      expect(run.exitCode).toBe(0);
      expect(run.presented?.data).toMatchObject({ migrations: [] });
    });

    it('labels the target @db for --from @empty --to @db', async () => {
      const cwd = await buildProject();
      mocks.readAllSignatures.mockResolvedValue(
        new Map([['app', { storageHash: C1, invariants: [], meta: {} }]]),
      );

      const run = await harness(ormConfig(cwd)).run(
        ['db', 'migrate', '--dry-run', '--from', '@empty', '--to', '@db'],
        { cwd, isTty: { stdout: true } },
      );
      const dbLines = drawingLines(run.presented?.presentation.human ?? []).filter((line) =>
        line.includes('@db'),
      );

      expect(run.exitCode).toBe(0);
      expect(dbLines).toHaveLength(1);
      expect(dbLines[0]).toContain(C1.slice(0, 7));
    });

    it.each([
      { argv: [] },
      { argv: ['--to', '@db'] },
      { argv: ['--from', '@empty', '--to', '@db'] },
    ])('refuses a signature outside the migration graph: $argv', async ({ argv }) => {
      const cwd = await buildProject();
      mocks.readAllSignatures.mockResolvedValue(
        new Map([['app', { storageHash: UNKNOWN, invariants: [], meta: {} }]]),
      );

      const run = await harness(ormConfig(cwd)).run(
        ['db', 'migrate', '--dry-run', ...argv, '--json'],
        { cwd },
      );

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({
        ok: false,
        error: { code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH' },
      });
    });

    it('refuses a signature at the emitted contract when the app space has no migrations', async () => {
      const cwd = await buildProjectWithoutMigrations();
      mocks.readAllSignatures.mockResolvedValue(
        new Map([['app', { storageHash: C2, invariants: [], meta: {} }]]),
      );

      const run = await harness(ormConfig(cwd)).run(['db', 'migrate', '--dry-run', '--json'], {
        cwd,
      });

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({
        ok: false,
        error: {
          code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
          meta: {
            spaceId: 'app',
            signature: { storageHash: C2 },
            targetHash: C2,
            missingMigrations: [],
          },
        },
      });
    });

    it.each([
      { argv: ['--from', '@db'], named: true },
      { argv: ['--from', EMPTY, '--to', '@db'], named: true },
      { argv: ['--from', EMPTY], named: false },
    ])(
      'names the database in the header only when the preview reads it: $argv',
      async ({ argv, named }) => {
        const cwd = await buildProject();
        mocks.readAllSignatures.mockResolvedValue(
          new Map([['app', { storageHash: C1, invariants: [], meta: {} }]]),
        );

        const run = await harness(ormConfig(cwd)).run(['db', 'migrate', '--dry-run', ...argv], {
          cwd,
          isTty: { stdout: true },
        });
        const header = run.presented?.presentation.human.find((block) => block.kind === 'fields');
        const labels = header?.kind === 'fields' ? header.rows.map((row) => row.label) : [];

        expect(labels.includes('database')).toBe(named);
      },
    );

    it('errors structurally for --to @db without a connection', async () => {
      const cwd = await buildProject();

      const run = await harness(ormConfig(cwd, { db: undefined })).run(
        ['db', 'migrate', '--dry-run', '--from', EMPTY, '--to', '@db', '--json'],
        { cwd },
      );

      expect(run.exitCode).not.toBe(0);
      expect(run.envelope).toMatchObject({
        ok: false,
        error: {
          code: 'CONFIG.DB_CONNECTION_REQUIRED',
          meta: { missingFlags: ['--db'] },
          nextActions: [
            expect.objectContaining({
              label: expect.stringContaining(
                `db migrate --dry-run --from ${EMPTY} --to @db --db $DATABASE_URL`,
              ),
            }),
          ],
        },
      });
    });
  });

  describe('the preview', () => {
    it('previews the route without applying anything', async () => {
      const cwd = await buildProject();

      const run = await harness(ormConfig(cwd)).run(['db', 'migrate', '--dry-run', '--json'], {
        cwd,
      });

      expect(run.exitCode).toBe(0);
      expect(mocks.migrate).not.toHaveBeenCalled();
      expect(run.presented?.data).toMatchObject({
        migrations: [
          expect.objectContaining({ spaceId: 'app', to: C1 }),
          expect.objectContaining({ spaceId: 'app', from: C1, to: C2 }),
        ],
      });
    });

    it('keeps the human-only rendering out of the result document', async () => {
      const cwd = await buildProject();

      const run = await harness(ormConfig(cwd)).run(['db', 'migrate', '--dry-run', '--json'], {
        cwd,
      });

      expect(resultMatchingOutputSchema('db migrate', run.envelope)).toBeDefined();
      expect(Object.keys(run.presented?.data ?? {}).sort()).toEqual([
        'advancedRef',
        'migrations',
        'mode',
        'pathDecision',
        'perSpace',
      ]);
    });

    it('ships the topology as a drawing whose spans carry tone', async () => {
      const cwd = await buildProject();

      const run = await harness(ormConfig(cwd)).run(['db', 'migrate', '--dry-run'], {
        cwd,
        isTty: { stdout: true },
      });
      const blocks = run.presented?.presentation.human ?? [];
      const drawings = blocks.filter((block) => block.kind === 'drawing');

      expect(blocks[0]).toMatchObject({ kind: 'fields', rail: true });
      expect(drawings).toHaveLength(2);
      expect(JSON.stringify(drawings)).not.toContain('\\u001b');
      expect(JSON.stringify(drawings)).toContain('"tone"');
    });

    it('announces how many migrations will run', async () => {
      const cwd = await buildProject();

      const run = await harness(ormConfig(cwd)).run(['db', 'migrate', '--dry-run'], {
        cwd,
        isTty: { stdout: true },
      });

      expect(run.presented?.presentation.human).toContainEqual({
        kind: 'summary',
        status: 'info',
        text: 'The following 2 migrations will run:',
      });
    });

    it('prints one data line per migration that will run: space, name, from and to', async () => {
      const cwd = await buildProject();

      const run = await harness(ormConfig(cwd)).run(['db', 'migrate', '--dry-run'], { cwd });

      expect(run.stdout).toBe(
        `app\t20260101_100000_111111\t\t${C1}\n` + `app\t20260101_100000_222222\t${C1}\t${C2}\n`,
      );
    });

    it('keeps every arrow in the run list in one column', async () => {
      const cwd = await buildProject();

      const run = await harness(ormConfig(cwd)).run(['db', 'migrate', '--dry-run'], {
        cwd,
        isTty: { stdout: true, stderr: true },
      });
      const rendered = stripAnsi(run.stderr).split('\n');
      const runList = rendered.slice(rendered.findIndex((line) => line.includes('will run:')) + 1);
      const arrowColumns = new Set(
        runList.filter((line) => line.includes('\u2192')).map((line) => line.indexOf('\u2192')),
      );

      expect(run.stdout).toBe('');
      expect(runList.filter((line) => line.includes('\u2192'))).toHaveLength(2);
      expect(arrowColumns.size).toBe(1);
    });

    it('plans offline when --from names a contract', async () => {
      const cwd = await buildProject();

      const run = await harness(ormConfig(cwd)).run(
        ['db', 'migrate', '--dry-run', '--from', C1, '--json'],
        {
          cwd,
        },
      );

      expect(run.exitCode).toBe(0);
      expect(mocks.connect).not.toHaveBeenCalled();
      expect(run.presented?.data).toMatchObject({
        migrations: [expect.objectContaining({ from: C1, to: C2 })],
      });
    });

    it('names the from-state and the target in the header', async () => {
      const cwd = await buildProject();

      const run = await harness(ormConfig(cwd)).run(
        ['db', 'migrate', '--dry-run', '--from', C1, '--to', C2],
        {
          cwd,
          isTty: { stdout: true },
        },
      );

      expect(run.presented?.presentation.human[0]).toEqual({
        kind: 'fields',
        rail: true,
        rows: [
          { label: 'migrations', value: 'migrations' },
          { label: 'from', value: C1 },
          { label: 'to', value: C2 },
        ],
      });
    });
  });
});
