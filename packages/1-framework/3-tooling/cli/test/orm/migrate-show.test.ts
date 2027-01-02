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
  recordingHarness,
  removeMigrateShowProjects,
  resetMigrateShowMocks,
  UNKNOWN,
  writePkg,
} from './fixtures/migrate-show-project';

const READS = new Set([
  'connect',
  'readAllSignatures',
  'readDatabaseConfig',
  'readLedger',
  'close',
]);

afterEach(removeMigrateShowProjects);
beforeEach(resetMigrateShowMocks);

describe('migrate --dry-run', () => {
  it('shows nothing to run when the database is already at the target', async () => {
    const cwd = await buildProject();
    mocks.readAllSignatures.mockResolvedValue(
      new Map([['app', { storageHash: C2, invariants: [], meta: {} }]]),
    );

    const run = await harness(ormConfig(cwd)).run(['db', 'migrate', '--dry-run', '--json'], {
      cwd,
    });

    expect(run.exitCode).toBe(0);
    expect(run.presented?.data).toMatchObject({ migrations: [] });
  });

  it('resolves --to given as a path to a migration directory', async () => {
    const cwd = await buildProject();
    const headDir = `migrations/app/20260101_100000_${C2.slice(7, 13)}`;
    mocks.readAllSignatures.mockResolvedValue(
      new Map([['app', { storageHash: C1, invariants: [], meta: {} }]]),
    );

    const run = await harness(ormConfig(cwd)).run(
      ['db', 'migrate', '--dry-run', '--to', headDir, '--json'],
      { cwd },
    );
    expect(run.exitCode).toBe(0);
    expect(run.presented?.data).toMatchObject({
      migrations: [expect.objectContaining({ from: C1, to: C2 })],
    });
  });

  it('errors when no path leads from the database to the target', async () => {
    const cwd = await buildProject();
    mocks.readAllSignatures.mockResolvedValue(
      new Map([['app', { storageHash: C2, invariants: [], meta: {} }]]),
    );

    const run = await harness(ormConfig(cwd)).run(
      ['db', 'migrate', '--dry-run', '--to', C1.slice(7, 13), '--json'],
      { cwd },
    );

    expect(run.exitCode).not.toBe(0);
    expect(run.envelope).toMatchObject({ ok: false });
  });

  it('requires a connection, and its retry asks for the database', async () => {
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
        meta: { missingFlags: ['--db'] },
        nextActions: [
          expect.objectContaining({
            label: expect.stringContaining('db migrate --dry-run --db $DATABASE_URL'),
          }),
        ],
      },
    });
    expect(JSON.stringify(run.envelope)).not.toContain('--from');
  });

  it('reads the database and nothing else: it takes no lock and writes nothing', async () => {
    const cwd = await buildProject();
    const called = new Set<string>();

    const run = await recordingHarness(called)(ormConfig(cwd)).run(
      ['db', 'migrate', '--dry-run', '--json'],
      { cwd },
    );

    expect(run.exitCode).toBe(0);
    expect(called).toContain('readAllSignatures');
    expect([...called].filter((name) => !READS.has(name))).toEqual([]);
  });

  it('previews a ref target whose invariants ride the ref, not the contract head', async () => {
    const cwd = await buildProject();
    await writeRef(join(cwd, 'migrations', 'app', 'refs'), 'prod', {
      hash: C2,
      invariants: ['inv-a'],
    });
    const appDir = join(cwd, 'migrations', 'app');
    await rm(join(appDir, `20260101_100000_${C1.slice(7, 13)}`), { recursive: true });
    await writePkg(
      appDir,
      {
        from: EMPTY,
        to: C1,
        providedInvariants: ['inv-a'],
        createdAt: '2026-01-01T10:00:00.000Z',
      },
      [{ id: 'data.inv-a', label: 'Backfill', operationClass: 'data', invariantId: 'inv-a' }],
    );

    const run = await harness(ormConfig(cwd)).run(
      ['db', 'migrate', '--dry-run', '--to', 'prod', '--json'],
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

  it.each([
    { argv: ['--advance-ref', 'Not A Ref'], code: 'MIGRATION.INVALID_REF_NAME' },
    { argv: ['--to', '@empty', '--advance-ref', 'staging'], code: 'MIGRATION.REF_TARGET_EMPTY' },
  ])('refuses a ref the run could not advance, as the run does: $argv', async ({ argv, code }) => {
    const cwd = await buildProject();

    const run = await harness(ormConfig(cwd)).run(
      ['db', 'migrate', '--dry-run', ...argv, '--json'],
      {
        cwd,
      },
    );

    expect(run.exitCode).not.toBe(0);
    expect(run.envelope).toMatchObject({ ok: false, error: { code } });
  });

  it('keeps the flags of the run in the retry it suggests when no connection is configured', async () => {
    const cwd = await buildProject();

    const run = await harness(ormConfig(cwd, { db: undefined })).run(
      [
        'db',
        'migrate',
        '--dry-run',
        '--to',
        'production',
        '--permit-policy-change',
        '--advance-ref',
        'staging',
        '--json',
      ],
      { cwd },
    );

    expect(run.envelope).toMatchObject({
      ok: false,
      error: {
        code: 'CONFIG.DB_CONNECTION_REQUIRED',
        nextActions: [
          expect.objectContaining({
            label: expect.stringContaining(
              'db migrate --dry-run --to production --advance-ref staging --permit-policy-change --db $DATABASE_URL',
            ),
          }),
        ],
      },
    });
  });

  it('refuses a ref requiring a data change no migration provides, as the run does', async () => {
    const cwd = await buildProject();
    await writeRef(join(cwd, 'migrations', 'app', 'refs'), 'prod', {
      hash: C2,
      invariants: ['never-written'],
    });

    const run = await harness(ormConfig(cwd)).run(
      ['db', 'migrate', '--dry-run', '--to', 'prod', '--json'],
      { cwd },
    );

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: { code: 'MIGRATION.UNKNOWN_INVARIANT' },
    });
  });

  describe('the @contract label', () => {
    it('marks the working contract, not the --to target', async () => {
      const cwd = await buildProject();

      const run = await harness(ormConfig(cwd)).run(
        ['db', 'migrate', '--dry-run', '--to', C1.slice(7, 13)],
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
        ['db', 'migrate', '--dry-run'],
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
    it('shows nothing to run for --to @db, which is where the database is', async () => {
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

    it('labels the target @db', async () => {
      const cwd = await buildProject();
      mocks.readAllSignatures.mockResolvedValue(
        new Map([['app', { storageHash: C1, invariants: [], meta: {} }]]),
      );

      const run = await harness(ormConfig(cwd)).run(['db', 'migrate', '--dry-run', '--to', '@db'], {
        cwd,
        isTty: { stdout: true },
      });
      const dbLines = drawingLines(run.presented?.presentation.human ?? []).filter((line) =>
        line.includes('@db'),
      );

      expect(run.exitCode).toBe(0);
      expect(dbLines).toHaveLength(1);
      expect(dbLines[0]).toContain(C1.slice(0, 7));
    });

    it.each([{ argv: [] }, { argv: ['--to', '@db'] }])(
      'refuses a signature outside the migration graph: $argv',
      async ({ argv }) => {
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
      },
    );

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

    it.each([{ argv: [] }, { argv: ['--to', '@db'] }])(
      'names the database in the header: $argv',
      async ({ argv }) => {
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

        expect(labels).toContain('database');
      },
    );

    it('errors structurally for --to @db without a connection', async () => {
      const cwd = await buildProject();

      const run = await harness(ormConfig(cwd, { db: undefined })).run(
        ['db', 'migrate', '--dry-run', '--to', '@db', '--json'],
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
              label: expect.stringContaining('db migrate --dry-run --to @db --db $DATABASE_URL'),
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

    const LIMITS = {
      kind: 'summary',
      status: 'info',
      text: "From the database, a dry run reads only Prisma's own records. The run can still stop, for example because of the database's version, missing permissions or the data.",
    };

    it('says after the list what it cannot know', async () => {
      const cwd = await buildProject();

      const run = await harness(ormConfig(cwd)).run(['db', 'migrate', '--dry-run'], {
        cwd,
        isTty: { stdout: true },
      });

      expect(run.presented?.presentation.human.at(-1)).toEqual(LIMITS);
    });

    it('says nothing of it when no migration would run', async () => {
      const cwd = await buildProject();
      mocks.readAllSignatures.mockResolvedValue(
        new Map([['app', { storageHash: C2, invariants: [], meta: {} }]]),
      );

      const run = await harness(ormConfig(cwd)).run(['db', 'migrate', '--dry-run'], {
        cwd,
        isTty: { stdout: true },
      });

      expect(run.presented?.presentation.human).not.toContainEqual(LIMITS);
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

    it('names the database and the target in the header', async () => {
      const cwd = await buildProject();
      mocks.readAllSignatures.mockResolvedValue(
        new Map([['app', { storageHash: C1, invariants: [], meta: {} }]]),
      );

      const run = await harness(ormConfig(cwd)).run(['db', 'migrate', '--dry-run', '--to', C2], {
        cwd,
        isTty: { stdout: true },
      });

      expect(run.presented?.presentation.human[0]).toEqual({
        kind: 'fields',
        rail: true,
        rows: [
          { label: 'migrations', value: 'migrations' },
          { label: 'database', value: 'postgres://****:****@localhost:5432/appdb' },
          { label: 'to', value: C2 },
        ],
      });
    });
  });
});
