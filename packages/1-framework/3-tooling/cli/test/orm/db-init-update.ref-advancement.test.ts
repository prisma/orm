import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { chmod, mkdir, readFile } from 'node:fs/promises';
import { ormConfigSection } from '@internal/config-loader';
import type { MigrationPlanOperation } from '@internal/framework-components/control';
import {
  contractSnapshotDir,
  writeContractSnapshot,
} from '@internal/migration-tools/contract-snapshot-store';
import { computeMigrationHash } from '@internal/migration-tools/hash';
import { formatMigrationDirName, writeMigrationPackage } from '@internal/migration-tools/io';
import type { MigrationMetadata } from '@internal/migration-tools/metadata';
import { ok } from '@internal/utils/result';
import { defineCommandFamily, type StreamEvent } from '@prisma/cli-engine';
import { join } from 'pathe';
import stripAnsi from 'strip-ansi';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ControlClient } from '../../src/control-api/types';
import { BIN_GROUPS, createBinCommands } from '../../src/orm/cli';
import { createOrmTestCli } from '../helpers/orm-test-cli';
import { createTestProjectDir, writeProjectManifest } from '../utils/test-project-dir';

const mocks = {
  connect: vi.fn(),
  dbInit: vi.fn(),
  dbUpdate: vi.fn(),
  renderContractDts: vi.fn(),
  close: vi.fn(),
};

const commands = createBinCommands(
  () =>
    ({
      connect: mocks.connect,
      dbInit: mocks.dbInit,
      dbUpdate: mocks.dbUpdate,
      renderContractDts: mocks.renderContractDts,
      close: mocks.close,
    }) as unknown as ControlClient,
);

const DESCRIPTOR = { familyId: 'sql', targetId: 'postgres', version: '1.0.0', create: () => ({}) };
const DEST_HASH = 'd'.repeat(64);
const SIGNATURE_HASH = 'a'.repeat(64);
const OTHER_DATABASE = 'postgres://user:secret@localhost:5432/other';
const RENDERED_CONTRACT_DTS = '// rendered\nexport type Contract = { rendered: true };\n';

let projectDir: string;
const projectDirs: string[] = [];

afterAll(() => {
  for (const dir of projectDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function result(mode: 'plan' | 'apply'): Record<string, unknown> {
  const operations = [{ id: 'op-1', label: 'create relation user', operationClass: 'additive' }];
  return {
    mode,
    appliedStatements: [],
    dataLoss: [],
    accessChanges: [],
    destination: { storageHash: DEST_HASH },
    plan: { operations },
    ...(mode === 'apply'
      ? {
          execution: { operationsPlanned: 1, operationsExecuted: 1 },
          signature: { storageHash: SIGNATURE_HASH },
        }
      : {}),
    perSpace: [{ spaceId: 'app', kind: 'app', operations }],
    summary: 'Done',
  };
}

beforeEach(() => {
  projectDir = createTestProjectDir('orm-db-ref-advancement');
  projectDirs.push(projectDir);
  writeProjectManifest(projectDir);
  writeFileSync(
    join(projectDir, 'contract.json'),
    JSON.stringify({
      formatVersion: 1,
      target: 'postgres',
      targetFamily: 'sql',
      storage: { storageHash: SIGNATURE_HASH },
    }),
  );
  writeFileSync(join(projectDir, 'contract.d.ts'), 'export type Contract = never;\n');
  mocks.connect.mockReset().mockResolvedValue(undefined);
  mocks.close.mockReset().mockResolvedValue(undefined);
  for (const run of [mocks.dbInit, mocks.dbUpdate]) {
    run
      .mockReset()
      .mockImplementation(async (options: { mode: 'plan' | 'apply' }) => ok(result(options.mode)));
  }
  mocks.renderContractDts.mockReset().mockResolvedValue(ok({ contractDts: RENDERED_CONTRACT_DTS }));
});

function ormConfig(): Record<string, unknown> {
  return {
    family: {
      kind: 'family',
      id: 'sql',
      familyId: 'sql',
      version: '1.0.0',
      emission: {},
      create: () => ({ deserializeContract: (json: unknown) => json }),
    },
    target: { ...DESCRIPTOR, kind: 'target', id: 'postgres', migrations: {} },
    adapter: { ...DESCRIPTOR, kind: 'adapter', id: 'pg' },
    driver: { ...DESCRIPTOR, kind: 'driver', id: 'pg-driver' },
    db: { connection: 'postgres://user:secret@localhost:5432/appdb' },
    contract: {
      source: { format: 'typescript', inputs: [], load: async () => ({}) },
      output: join(projectDir, 'contract.json'),
      typesModule: '@acme/orm-db/contract-types',
    },
  };
}

function run(argv: readonly string[], env: Record<string, string> = {}) {
  return createOrmTestCli({ commands, groups: BIN_GROUPS, orm: ormConfig() }).run(
    [...argv, '--json'],
    { cwd: projectDir, env },
  );
}

function envelopeOf(json: readonly StreamEvent[]): unknown {
  const terminal = json.at(-1);
  return terminal?.kind === 'result' ? terminal.envelope : undefined;
}

function refsDir(): string {
  return join(projectDir, 'migrations', 'app', 'refs');
}

async function refHash(name: string): Promise<string | undefined> {
  const path = join(refsDir(), `${name}.json`);
  if (!existsSync(path)) return undefined;
  return (JSON.parse(await readFile(path, 'utf-8')) as { hash: string }).hash;
}

async function storeSnapshot(hash: string): Promise<void> {
  await writeContractSnapshot(join(projectDir, 'migrations'), hash, {
    contractJson: {
      formatVersion: 1,
      target: 'postgres',
      targetFamily: 'sql',
      storage: { storageHash: hash },
    },
    contractDts: RENDERED_CONTRACT_DTS,
  });
}

/** A migration on disk from the empty contract to `to`, so `migration ref set` accepts `to`. */
async function writeMigrationTo(to: string): Promise<void> {
  const operation: MigrationPlanOperation = {
    id: 'table.user',
    label: 'Create user',
    operationClass: 'additive',
  };
  const base: Omit<MigrationMetadata, 'migrationHash'> = {
    from: null,
    to,
    providedInvariants: [],
    createdAt: '2026-01-01T10:00:00.000Z',
  };
  await writeMigrationPackage(
    join(
      projectDir,
      'migrations',
      'app',
      formatMigrationDirName(new Date('2026-01-01T10:00:00Z'), 'init'),
    ),
    { ...base, migrationHash: computeMigrationHash(base, [operation]) },
    [operation],
  );
}

/** The lines the terminal shows for the CI notice: its line and any indented lines under it. */
function noticeLines(stderr: string): readonly string[] {
  const lines = stripAnsi(stderr).split('\n');
  const start = lines.findIndex((line) => line.includes('[MIGRATION.REF_NOT_ADVANCED_IN_CI]'));
  if (start < 0) return [];
  const end = lines.findIndex((line, index) => index > start && !line.startsWith('  '));
  return lines.slice(start, end < 0 ? undefined : end);
}

function snapshotDirOf(hash: string): string {
  return contractSnapshotDir(join(projectDir, 'migrations'), hash);
}

/** Runs the first command the settled result's diagnostic with `code` suggests, as printed. */
function runSuggestedCommand(json: readonly StreamEvent[], code = 'MIGRATION.REF_NOT_WRITTEN') {
  const envelope = envelopeOf(json) as {
    diagnostics: { code: string; nextActions: { kind: string; command?: string }[] }[];
  };
  const command = envelope.diagnostics
    .find((diagnostic) => diagnostic.code === code)
    ?.nextActions.find((action) => action.kind === 'run-command')?.command;
  if (command === undefined) throw new Error('no command to run');
  const [, ...argv] = command.replaceAll("'", '').split(' ');
  return run(argv);
}

describe.each([
  { command: 'init', apply: mocks.dbInit, changed: 'Database initialized' },
  { command: 'update', apply: mocks.dbUpdate, changed: 'Database updated' },
] as const)('db $command and the db ref', ({ command, apply, changed }) => {
  const db = ['db', command] as const;

  it('advances db when the connection comes from the config and the CLI does not detect CI', async () => {
    const settled = await run(db);

    expect(settled.exitCode).toBe(0);
    expect(settled.presented?.data).toMatchObject({
      advancedRef: { name: 'db', hash: SIGNATURE_HASH },
      plannedAdvanceRef: null,
    });
    expect(envelopeOf(settled.json)).toMatchObject({ ok: true, diagnostics: [] });
    expect(await refHash('db')).toBe(SIGNATURE_HASH);
  });

  it('advances db when the CI variable is false', async () => {
    const settled = await run(db, { CI: 'false', GITHUB_ACTIONS: 'true' });

    expect(settled.presented?.data).toMatchObject({ advancedRef: { name: 'db' } });
  });

  it('writes no ref in CI, and says so in one line, but still stores the snapshot of the contract it applied', async () => {
    const settled = await run(db, { CI: 'true' });

    expect(settled.exitCode).toBe(0);
    expect(settled.presented?.data).toMatchObject({ advancedRef: null });
    expect(existsSync(refsDir())).toBe(false);
    expect(existsSync(join(snapshotDirOf(SIGNATURE_HASH), 'contract.json'))).toBe(true);
    expect(envelopeOf(settled.json)).toMatchObject({
      ok: true,
      diagnostics: [
        {
          code: 'MIGRATION.REF_NOT_ADVANCED_IN_CI',
          severity: 'info',
          summary:
            'Ref db not advanced because CI was detected. Silence this warning with --no-advance-ref.',
          nextActions: [],
        },
      ],
    });
    expect(JSON.stringify(envelopeOf(settled.json))).not.toContain('"why"');
  });

  it('plans a dry run, and after an apply warns that neither the snapshot nor the ref was written, when the snapshot store cannot be read', async () => {
    const snapshotsDir = join(projectDir, 'migrations', 'snapshots');
    await mkdir(snapshotsDir, { recursive: true });
    await chmod(snapshotsDir, 0o000);

    const previewed = await run([...db, '--dry-run']).finally(() => chmod(snapshotsDir, 0o755));
    await chmod(snapshotsDir, 0o000);
    const applied = await run(db).finally(() => chmod(snapshotsDir, 0o755));

    expect(previewed.exitCode).toBe(0);
    expect(previewed.presented?.data).toMatchObject({
      plannedAdvanceRef: { name: 'db', hash: DEST_HASH },
    });
    expect(applied.exitCode).toBe(0);
    expect(JSON.stringify(applied.events)).not.toContain('Kept the');
    expect(envelopeOf(applied.json)).toMatchObject({
      ok: true,
      diagnostics: [
        {
          code: 'MIGRATION.CONTRACT_SNAPSHOT_NOT_WRITTEN',
          why: expect.stringContaining(snapshotsDir),
          meta: { hash: SIGNATURE_HASH, causeCode: 'EACCES' },
        },
        {
          code: 'MIGRATION.REF_NOT_WRITTEN',
          why: expect.stringContaining(snapshotsDir),
          meta: { name: 'db', hash: SIGNATURE_HASH, causeCode: 'EACCES' },
        },
      ],
    });
  });

  it('writes no ref when a CI service variable is set without CI', async () => {
    const settled = await run(db, { BUILD_NUMBER: '17' });

    expect(settled.presented?.data).toMatchObject({ advancedRef: null });
    expect(envelopeOf(settled.json)).toMatchObject({
      diagnostics: [{ code: 'MIGRATION.REF_NOT_ADVANCED_IN_CI' }],
    });
  });

  it('prints the notice as one line and its docs link in CI, as the published CLI does', async () => {
    const settled = await createOrmTestCli({
      commands,
      groups: BIN_GROUPS,
      commandFamilies: [
        defineCommandFamily({
          configSection: ormConfigSection,
          commands,
          docsBaseUrl: 'https://docs.example/errors/',
        }),
      ],
      orm: ormConfig(),
    }).run([...db], { cwd: projectDir, env: { CI: 'true' } });

    expect(noticeLines(settled.stderr)).toEqual([
      'ℹ [MIGRATION.REF_NOT_ADVANCED_IN_CI] Ref db not advanced because CI was detected. Silence this warning with --no-advance-ref.',
      '  docs: https://docs.example/errors/MIGRATION.REF_NOT_ADVANCED_IN_CI',
    ]);
  });

  it('prints the notice as one line in CI', async () => {
    const settled = await createOrmTestCli({
      commands,
      groups: BIN_GROUPS,
      orm: ormConfig(),
    }).run([...db], { cwd: projectDir, env: { CI: 'true' } });

    expect(noticeLines(settled.stderr)).toEqual([
      'ℹ [MIGRATION.REF_NOT_ADVANCED_IN_CI] Ref db not advanced because CI was detected. Silence this warning with --no-advance-ref.',
    ]);
  });

  it('writes no ref with --db and says nothing about CI, but still stores the snapshot of the contract it applied', async () => {
    const settled = await run([...db, '--db', OTHER_DATABASE], { CI: 'true' });

    expect(settled.presented?.data).toMatchObject({ advancedRef: null });
    expect(envelopeOf(settled.json)).toMatchObject({ ok: true, diagnostics: [] });
    expect(
      existsSync(
        join(contractSnapshotDir(join(projectDir, 'migrations'), SIGNATURE_HASH), 'contract.json'),
      ),
    ).toBe(true);
  });

  it('writes the ref --advance-ref names in CI', async () => {
    const settled = await run([...db, '--advance-ref', 'staging'], { CI: 'true' });

    expect(settled.presented?.data).toMatchObject({
      advancedRef: { name: 'staging', hash: SIGNATURE_HASH },
    });
    expect(envelopeOf(settled.json)).toMatchObject({ ok: true, diagnostics: [] });
    expect(await refHash('staging')).toBe(SIGNATURE_HASH);
  });

  it('writes the ref --advance-ref names with --db', async () => {
    const settled = await run([...db, '--db', OTHER_DATABASE, '--advance-ref', 'staging']);

    expect(settled.presented?.data).toMatchObject({ advancedRef: { name: 'staging' } });
    expect(await refHash('staging')).toBe(SIGNATURE_HASH);
    expect(await refHash('db')).toBeUndefined();
  });

  it('writes no ref with --no-advance-ref and says nothing about CI, but still stores the snapshot of the contract it applied', async () => {
    const settled = await run([...db, '--no-advance-ref'], { CI: 'true' });

    expect(settled.exitCode).toBe(0);
    expect(settled.presented?.data).toMatchObject({ advancedRef: null });
    expect(envelopeOf(settled.json)).toMatchObject({ ok: true, diagnostics: [] });
    expect(existsSync(refsDir())).toBe(false);
    expect(
      existsSync(
        join(contractSnapshotDir(join(projectDir, 'migrations'), SIGNATURE_HASH), 'contract.json'),
      ),
    ).toBe(true);
  });

  it('refuses --advance-ref together with --no-advance-ref before connecting', async () => {
    const settled = await run([...db, '--advance-ref', 'staging', '--no-advance-ref']);

    expect(settled.exitCode).toBe(2);
    expect(envelopeOf(settled.json)).toMatchObject({
      ok: false,
      error: { code: 'CLI.ADVANCE_REF_ARG_CONFLICT' },
    });
    expect(mocks.connect).not.toHaveBeenCalled();
  });

  it('refuses an invalid ref name before the database changes', async () => {
    const settled = await run([...db, '--advance-ref', 'bad ref name']);

    expect(settled.exitCode).toBe(2);
    expect(envelopeOf(settled.json)).toMatchObject({
      ok: false,
      error: { code: 'MIGRATION.INVALID_REF_NAME' },
    });
    expect(apply).not.toHaveBeenCalled();
  });

  it('warns and still succeeds when the snapshot cannot be written, and each suggested command writes what it names', async () => {
    const snapshotsDir = join(projectDir, 'migrations', 'snapshots');
    await mkdir(snapshotsDir, { recursive: true });
    await chmod(snapshotsDir, 0o555);

    const settled = await run(db).finally(() => chmod(snapshotsDir, 0o755));

    expect(settled.exitCode).toBe(0);
    expect(settled.presented?.data).toMatchObject({ ok: true, advancedRef: null });
    expect(envelopeOf(settled.json)).toMatchObject({
      ok: true,
      diagnostics: [
        {
          code: 'MIGRATION.CONTRACT_SNAPSHOT_NOT_WRITTEN',
          severity: 'warn',
          summary: expect.stringMatching(
            new RegExp(
              `^${changed}, but the contract snapshot \\S*migrations/snapshots/${SIGNATURE_HASH}/contract\\.json was not written$`,
            ),
          ),
          why: expect.stringMatching(
            /EACCES.*\. The next db update needs this snapshot, the previous version of your contract that db update compares your contract with, for example to know what a --rename renames\.$/,
          ),
          nextActions: [
            {
              kind: 'run-command',
              label: `Once the snapshot store is writable, run db ${command} again: it applies nothing unless the contract changed since, and writes the snapshot`,
              command: `prisma-test db ${command}`,
            },
          ],
          meta: { hash: SIGNATURE_HASH, causeCode: 'EACCES' },
        },
        {
          code: 'MIGRATION.REF_NOT_WRITTEN',
          severity: 'warn',
          summary: `${changed}, but ref "db" was not written`,
          why: expect.stringMatching(
            new RegExp(
              `EACCES.*\\. The command below runs db ${command} again: it applies nothing if the contract has not changed since, and applies the change if it has$`,
            ),
          ),
          nextActions: [
            {
              kind: 'run-command',
              label: `Once the directory is writable, run db ${command} again: it applies nothing unless the contract changed since, and writes ref "db"`,
              command: `prisma-test db ${command} --advance-ref db`,
            },
          ],
          meta: { name: 'db', hash: SIGNATURE_HASH, causeCode: 'EACCES' },
        },
      ],
    });
    expect(await refHash('db')).toBeUndefined();
    expect(existsSync(snapshotDirOf(SIGNATURE_HASH))).toBe(false);

    const snapshotRun = await runSuggestedCommand(
      settled.json,
      'MIGRATION.CONTRACT_SNAPSHOT_NOT_WRITTEN',
    );
    expect(snapshotRun.exitCode).toBe(0);
    expect(existsSync(join(snapshotDirOf(SIGNATURE_HASH), 'contract.json'))).toBe(true);

    rmSync(refsDir(), { recursive: true, force: true });
    const refRun = await runSuggestedCommand(settled.json, 'MIGRATION.REF_NOT_WRITTEN');
    expect(refRun.exitCode).toBe(0);
    expect(await refHash('db')).toBe(SIGNATURE_HASH);
  });

  it('suggests the same run again when only the ref file cannot be written and no migration ends at the contract', async () => {
    await storeSnapshot(SIGNATURE_HASH);
    await mkdir(refsDir(), { recursive: true });
    await chmod(refsDir(), 0o555);

    const settled = await run(db).finally(() => chmod(refsDir(), 0o755));

    expect(settled.exitCode).toBe(0);
    expect(envelopeOf(settled.json)).toMatchObject({
      diagnostics: [
        {
          code: 'MIGRATION.REF_NOT_WRITTEN',
          nextActions: [
            {
              label: `Once the directory is writable, run db ${command} again: it applies nothing unless the contract changed since, and writes ref "db"`,
              command: `prisma-test db ${command} --advance-ref db`,
            },
          ],
        },
      ],
    });
    const suggested = await runSuggestedCommand(settled.json);
    expect(suggested.exitCode).toBe(0);
    expect(await refHash('db')).toBe(SIGNATURE_HASH);
  });

  it('suggests migration ref set when only the ref file cannot be written and a migration ends at the contract, and that command works', async () => {
    await writeMigrationTo(SIGNATURE_HASH);
    await storeSnapshot(SIGNATURE_HASH);
    await mkdir(refsDir(), { recursive: true });
    await chmod(refsDir(), 0o555);

    const settled = await run(db).finally(() => chmod(refsDir(), 0o755));

    expect(settled.exitCode).toBe(0);
    expect(envelopeOf(settled.json)).toMatchObject({
      diagnostics: [
        {
          code: 'MIGRATION.REF_NOT_WRITTEN',
          nextActions: [
            {
              label: 'Point ref "db" at the contract the database is at',
              command: `prisma-test migration ref set db ${SIGNATURE_HASH}`,
            },
          ],
        },
      ],
    });
    apply.mockClear();
    const suggested = await runSuggestedCommand(settled.json);
    expect(suggested.exitCode).toBe(0);
    expect(apply).not.toHaveBeenCalled();
    expect(await refHash('db')).toBe(SIGNATURE_HASH);
  });

  describe('--dry-run', () => {
    it('reports the ref an apply would advance, and writes nothing', async () => {
      const settled = await run([...db, '--dry-run']);

      expect(settled.presented?.data).toMatchObject({
        advancedRef: null,
        plannedAdvanceRef: { name: 'db', hash: DEST_HASH },
      });
      expect(existsSync(join(projectDir, 'migrations'))).toBe(false);
    });

    it('reports no ref in CI, and says in one line that an apply would not advance one', async () => {
      const settled = await run([...db, '--dry-run'], { CI: 'true' });

      expect(settled.presented?.data).toMatchObject({ plannedAdvanceRef: null });
      expect(envelopeOf(settled.json)).toMatchObject({
        ok: true,
        diagnostics: [
          {
            code: 'MIGRATION.REF_NOT_ADVANCED_IN_CI',
            severity: 'info',
            summary:
              'Ref db would not be advanced because CI was detected. Silence this warning with --no-advance-ref.',
            nextActions: [],
          },
        ],
      });
      expect(existsSync(join(projectDir, 'migrations'))).toBe(false);
    });

    it('prints the preview notice as one line in CI', async () => {
      const settled = await createOrmTestCli({
        commands,
        groups: BIN_GROUPS,
        orm: ormConfig(),
      }).run([...db, '--dry-run'], { cwd: projectDir, env: { CI: 'true' } });

      expect(noticeLines(settled.stderr)).toEqual([
        'ℹ [MIGRATION.REF_NOT_ADVANCED_IN_CI] Ref db would not be advanced because CI was detected. Silence this warning with --no-advance-ref.',
      ]);
    });

    it('says nothing about CI on a dry run with --no-advance-ref', async () => {
      const settled = await run([...db, '--dry-run', '--no-advance-ref'], { CI: 'true' });

      expect(envelopeOf(settled.json)).toMatchObject({ ok: true, diagnostics: [] });
    });

    it('reports the ref --advance-ref names in CI', async () => {
      const settled = await run([...db, '--dry-run', '--advance-ref', 'staging'], { CI: 'true' });

      expect(settled.presented?.data).toMatchObject({
        plannedAdvanceRef: { name: 'staging', hash: DEST_HASH },
      });
    });

    it('reports no ref with --no-advance-ref', async () => {
      const settled = await run([...db, '--dry-run', '--no-advance-ref']);

      expect(settled.presented?.data).toMatchObject({ plannedAdvanceRef: null });
    });
  });
});
