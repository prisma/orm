import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { chmod, mkdir, readFile } from 'node:fs/promises';
import { writeContractSnapshot } from '@internal/migration-tools/contract-snapshot-store';
import { ok } from '@internal/utils/result';
import type { StreamEvent } from '@prisma/cli-engine';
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
const MARKER_HASH = 'a'.repeat(64);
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
          marker: { storageHash: MARKER_HASH },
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
    JSON.stringify({ formatVersion: 1, storage: { storageHash: MARKER_HASH } }),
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
      create: () => ({}),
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

/** Runs the first command the settled result's first diagnostic suggests, as printed. */
function runSuggestedCommand(json: readonly StreamEvent[]) {
  const envelope = envelopeOf(json) as {
    diagnostics: { nextActions: { kind: string; command?: string }[] }[];
  };
  const command = envelope.diagnostics[0]?.nextActions.find(
    (action) => action.kind === 'run-command',
  )?.command;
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
      advancedRef: { name: 'db', hash: MARKER_HASH },
      plannedAdvanceRef: null,
    });
    expect(envelopeOf(settled.json)).toMatchObject({ ok: true, diagnostics: [] });
    expect(await refHash('db')).toBe(MARKER_HASH);
  });

  it('advances db when the CI variable is false', async () => {
    const settled = await run(db, { CI: 'false', GITHUB_ACTIONS: 'true' });

    expect(settled.presented?.data).toMatchObject({ advancedRef: { name: 'db' } });
  });

  it('writes no ref in CI, and says so', async () => {
    const settled = await run(db, { CI: 'true' });

    expect(settled.exitCode).toBe(0);
    expect(settled.presented?.data).toMatchObject({ advancedRef: null });
    expect(existsSync(refsDir())).toBe(false);
    expect(envelopeOf(settled.json)).toMatchObject({
      ok: true,
      diagnostics: [
        {
          code: 'MIGRATION.REF_NOT_ADVANCED_IN_CI',
          severity: 'info',
          summary: 'Ref "db" was not advanced: the CLI detected CI',
          why: expect.stringContaining(`db ${command} advances the db ref only outside CI`),
          nextActions: [
            { kind: 'user-choice' },
            {
              kind: 'run-command',
              label: 'If this is your development machine and not CI: advance ref "db" now',
              command: `prisma-test db ${command} --advance-ref db`,
            },
            {
              kind: 'user-choice',
              label: 'In a pipeline: pass --no-advance-ref to silence this notice',
            },
          ],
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

  it('prints why it wrote no ref in CI', async () => {
    const settled = await createOrmTestCli({
      commands,
      groups: BIN_GROUPS,
      orm: ormConfig(),
    }).run([...db], { cwd: projectDir, env: { CI: 'true' } });

    expect(stripAnsi(settled.stderr)).toContain('Ref "db" was not advanced: the CLI detected CI');
  });

  it('writes no ref with --db, and says nothing about CI', async () => {
    const settled = await run([...db, '--db', OTHER_DATABASE], { CI: 'true' });

    expect(settled.presented?.data).toMatchObject({ advancedRef: null });
    expect(envelopeOf(settled.json)).toMatchObject({ ok: true, diagnostics: [] });
    expect(mocks.renderContractDts).not.toHaveBeenCalled();
  });

  it('writes the ref --advance-ref names in CI', async () => {
    const settled = await run([...db, '--advance-ref', 'staging'], { CI: 'true' });

    expect(settled.presented?.data).toMatchObject({
      advancedRef: { name: 'staging', hash: MARKER_HASH },
    });
    expect(envelopeOf(settled.json)).toMatchObject({ ok: true, diagnostics: [] });
    expect(await refHash('staging')).toBe(MARKER_HASH);
  });

  it('writes the ref --advance-ref names with --db', async () => {
    const settled = await run([...db, '--db', OTHER_DATABASE, '--advance-ref', 'staging']);

    expect(settled.presented?.data).toMatchObject({ advancedRef: { name: 'staging' } });
    expect(await refHash('staging')).toBe(MARKER_HASH);
    expect(await refHash('db')).toBeUndefined();
  });

  it('writes no ref with --no-advance-ref, and says nothing about CI', async () => {
    const settled = await run([...db, '--no-advance-ref'], { CI: 'true' });

    expect(settled.exitCode).toBe(0);
    expect(settled.presented?.data).toMatchObject({ advancedRef: null });
    expect(envelopeOf(settled.json)).toMatchObject({ ok: true, diagnostics: [] });
    expect(existsSync(refsDir())).toBe(false);
    expect(mocks.renderContractDts).not.toHaveBeenCalled();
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

  it('warns and still succeeds when the snapshot cannot be written, and the suggested command writes it', async () => {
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
          code: 'MIGRATION.REF_NOT_WRITTEN',
          severity: 'warn',
          summary: `${changed}, but ref "db" was not written`,
          why: expect.stringContaining('EACCES'),
          nextActions: [
            {
              kind: 'run-command',
              label: 'Write ref "db" and its snapshot once the directory is writable',
              command: `prisma-test db ${command} --advance-ref db`,
            },
          ],
          meta: { name: 'db', hash: MARKER_HASH, causeCode: 'EACCES' },
        },
      ],
    });
    expect(await refHash('db')).toBeUndefined();

    const suggested = await runSuggestedCommand(settled.json);
    expect(suggested.exitCode).toBe(0);
    expect(await refHash('db')).toBe(MARKER_HASH);
  });

  it('suggests the same run again when only the ref file cannot be written, since the contract need not be in the migration graph', async () => {
    await writeContractSnapshot(join(projectDir, 'migrations'), MARKER_HASH, {
      contractJson: { formatVersion: 1, storage: { storageHash: MARKER_HASH } },
      contractDts: RENDERED_CONTRACT_DTS,
    });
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
              label: 'Write ref "db" once the directory is writable',
              command: `prisma-test db ${command} --advance-ref db`,
            },
          ],
        },
      ],
    });
    const suggested = await runSuggestedCommand(settled.json);
    expect(suggested.exitCode).toBe(0);
    expect(await refHash('db')).toBe(MARKER_HASH);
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

    it('reports no ref in CI, and no notice, since nothing was applied', async () => {
      const settled = await run([...db, '--dry-run'], { CI: 'true' });

      expect(settled.presented?.data).toMatchObject({ plannedAdvanceRef: null });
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
