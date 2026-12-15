import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import type { PrismaConfig } from '@internal/config/config-types';
import { contractSnapshotDir } from '@internal/migration-tools/contract-snapshot-store';
import { dirname, join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { executeMigrationNewCommand } from '../../src/control-api/operations/migration-new';
import { harness } from './fixtures/migration-plan-project';
import {
  createOfflineProject,
  OFFLINE_MIGRATION_MODULE,
  type OfflineProject,
  offlineConfig,
  removeOfflineProjects,
  renderContractDtsMock,
  resetRenderContractDtsMock,
  seedDbRef,
  seedMigrationPackage,
} from './fixtures/offline-project';

const HASH_TO = `c0ffee${'0'.repeat(58)}`;
const HASH_FROM = `beef${'1'.repeat(60)}`;
const HASH_OTHER = `dead${'2'.repeat(60)}`;

/** Two migrations planned off the empty database: HASH_FROM and HASH_OTHER are both tips. */
async function forkedProject(): Promise<OfflineProject> {
  const project = await createOfflineProject({ storageHash: HASH_TO });
  await seedMigrationPackage({
    appMigrationsDir: project.appMigrationsDir,
    dirName: '20260101T0000_left',
    from: null,
    to: HASH_FROM,
  });
  await seedMigrationPackage({
    appMigrationsDir: project.appMigrationsDir,
    dirName: '20260102T0000_right',
    from: null,
    to: HASH_OTHER,
  });
  return project;
}

beforeEach(resetRenderContractDtsMock);
afterEach(removeOfflineProjects);

async function scaffoldedDirs(project: OfflineProject): Promise<readonly string[]> {
  return (await readdir(project.appMigrationsDir)).filter((entry) => entry !== 'refs').sort();
}

describe('migration new', () => {
  it('settles as a completed envelope carrying the scaffold document', async () => {
    const project = await createOfflineProject({ storageHash: HASH_TO });

    const run = await harness(project).run(['migration', 'new', '--name', 'split-name'], {
      cwd: project.dir,
    });
    const dirs = await scaffoldedDirs(project);

    expect(run.exitCode).toBe(0);
    expect(run.presented?.data).toEqual({
      ok: true,
      dir: join('migrations', 'app', dirs[0] ?? ''),
      from: null,
      to: HASH_TO,
      summary: `Scaffolded migration at ${join('migrations', 'app', dirs[0] ?? '')}`,
    });
    expect(run.presented?.diagnostics).toEqual([]);
  });

  it('writes the package, its stub and the destination snapshot', async () => {
    const project = await createOfflineProject({ storageHash: HASH_TO });

    await harness(project).run(['migration', 'new'], { cwd: project.dir });
    const [dirName] = await scaffoldedDirs(project);
    const packageDir = join(project.appMigrationsDir, dirName ?? '');

    expect(dirName).toMatch(/_migration$/);
    expect(await readFile(join(packageDir, 'migration.ts'), 'utf-8')).toBe(
      `// empty migration importing ${OFFLINE_MIGRATION_MODULE}\n`,
    );
    expect(JSON.parse(await readFile(join(packageDir, 'ops.json'), 'utf-8'))).toEqual([]);
    expect(
      await readFile(join(project.migrationsDir, 'snapshots', HASH_TO, 'contract.json'), 'utf-8'),
    ).toContain(HASH_TO);
  });

  it('presents the scaffold as a header, a confirmation and the contract edge', async () => {
    const project = await createOfflineProject({ storageHash: HASH_TO });

    const run = await harness(project).run(['migration', 'new'], {
      cwd: project.dir,
      isTty: { stdout: true },
    });
    const [dirName] = await scaffoldedDirs(project);
    const dir = join('migrations', 'app', dirName ?? '');

    expect(run.presented?.presentation.human).toEqual([
      {
        kind: 'fields',
        rail: true,
        rows: [
          { label: 'contract', value: join('output', 'contract.json') },
          { label: 'migrations', value: join('migrations', 'app') },
        ],
      },
      { kind: 'summary', status: 'ok', text: `Scaffolded migration at ${dir}` },
      {
        kind: 'fields',
        rows: [
          { label: 'from', value: [{ text: '(baseline)', tone: 'muted' }] },
          { label: 'to', value: [{ text: HASH_TO, tone: 'identifier' }] },
        ],
      },
    ]);
  });

  it('names editing and running the stub as the typed next actions', async () => {
    const project = await createOfflineProject({ storageHash: HASH_TO });

    const run = await harness(project).run(['migration', 'new'], {
      cwd: project.dir,
      isTty: { stdout: true },
    });
    const [dirName] = await scaffoldedDirs(project);
    const migrationTs = join('migrations', 'app', dirName ?? '', 'migration.ts');

    expect(run.presented?.presentation.next).toEqual([
      { kind: 'edit-file', label: `Write the migration body in ${migrationTs}` },
      {
        kind: 'run-command',
        label: 'Run it to self-emit ops.json and attest the package',
        command: `node ${migrationTs}`,
      },
    ]);
  });

  it('repeats the --config it was given in the command that runs the stub', async () => {
    const project = await createOfflineProject({ storageHash: HASH_TO });

    const run = await harness(project).run(['migration', 'new', '--config', 'prisma.config.ts'], {
      cwd: project.dir,
      isTty: { stdout: true },
    });
    const [dirName] = await scaffoldedDirs(project);
    const migrationTs = join('migrations', 'app', dirName ?? '', 'migration.ts');

    expect(run.presented?.presentation.next?.at(-1)).toEqual({
      kind: 'run-command',
      label: 'Run it to self-emit ops.json and attest the package',
      command: `node ${migrationTs} --config prisma.config.ts`,
    });
  });

  it('prints the directory it scaffolded', async () => {
    const project = await createOfflineProject({ storageHash: HASH_TO });

    const run = await harness(project).run(['migration', 'new'], { cwd: project.dir });
    const [dirName] = await scaffoldedDirs(project);

    expect(run.stdout).toBe(`${join('migrations', 'app', dirName ?? '')}\n`);
  });

  it('takes the db ref as the origin when --from is absent', async () => {
    const project = await createOfflineProject({ storageHash: HASH_TO });
    await seedMigrationPackage({
      appMigrationsDir: project.appMigrationsDir,
      dirName: '20260101T0000_initial',
      from: null,
      to: HASH_FROM,
    });
    await seedDbRef({ appMigrationsDir: project.appMigrationsDir, storageHash: HASH_FROM });

    const run = await harness(project).run(['migration', 'new', '--json'], {
      cwd: project.dir,
    });

    expect(run.exitCode).toBe(0);
    expect(run.presented?.data).toMatchObject({ from: HASH_FROM, to: HASH_TO });
  });

  it('refuses without --from when migrations exist but no db ref names the origin', async () => {
    const project = await createOfflineProject({ storageHash: HASH_TO });
    await seedMigrationPackage({
      appMigrationsDir: project.appMigrationsDir,
      dirName: '20260101T0000_initial',
      from: null,
      to: HASH_FROM,
    });

    const run = await harness(project).run(['migration', 'new', '--json'], {
      cwd: project.dir,
    });

    expect(run.exitCode).toBe(2);
    expect(run.json.at(-1)).toMatchObject({
      kind: 'result',
      envelope: { ok: false, error: { code: 'MIGRATION.PLAN_ORIGIN_UNKNOWN' } },
    });
    expect(await scaffoldedDirs(project)).toEqual(['20260101T0000_initial']);
  });

  it.each([
    { config: 'has no value', overrides: {}, update: '{bin} db update --db <url>' },
    {
      config: 'has a value',
      overrides: { db: { connection: 'postgres://localhost/app' } },
      update: '{bin} db update',
    },
  ])(
    'advises $update to advance the db ref when db.connection in the config $config',
    async ({ overrides, update }) => {
      const project = await createOfflineProject({ storageHash: HASH_TO });
      await seedMigrationPackage({
        appMigrationsDir: project.appMigrationsDir,
        dirName: '20260101T0000_initial',
        from: null,
        to: HASH_FROM,
      });

      const result = await executeMigrationNewCommand({
        config: {
          ...offlineConfig({ project }),
          baseDir: project.dir,
          ...overrides,
        } as unknown as PrismaConfig,
        cwd: project.dir,
        client: { renderContractDts: renderContractDtsMock },
      });

      expect(result.ok ? undefined : result.failure.fix).toContain(`advance it via \`${update}\`.`);
    },
  );

  it('repeats --config in the contract emit it advises when the contract has not been emitted', async () => {
    const project = await createOfflineProject({ storageHash: HASH_TO });

    const result = await executeMigrationNewCommand({
      config: {
        ...offlineConfig({ project }),
        baseDir: project.dir,
        contract: {
          source: { format: 'typescript', inputs: [], load: async () => ({}) },
          output: join(project.dir, 'output', 'missing.json'),
          typesModule: '@acme/orm-db/contract-types',
        },
      } as unknown as PrismaConfig,
      cwd: project.dir,
      configPath: 'app/prisma.config.ts',
      client: { renderContractDts: renderContractDtsMock },
    });

    expect(result.ok ? undefined : result.failure.fix).toBe(
      'Run `{bin} contract emit --config app/prisma.config.ts` first to generate the contract',
    );
  });

  it('scaffolds from the db ref on a forked graph', async () => {
    const project = await forkedProject();
    await seedDbRef({ appMigrationsDir: project.appMigrationsDir, storageHash: HASH_FROM });

    const run = await harness(project).run(['migration', 'new', '--json'], {
      cwd: project.dir,
    });

    expect(run.exitCode).toBe(0);
    expect(run.presented?.data).toMatchObject({ from: HASH_FROM, to: HASH_TO });
  });

  it('refuses a db ref on an empty graph instead of scaffolding from nothing', async () => {
    const project = await createOfflineProject({ storageHash: HASH_TO });
    await seedDbRef({ appMigrationsDir: project.appMigrationsDir, storageHash: HASH_FROM });

    const run = await harness(project).run(['migration', 'new', '--json'], {
      cwd: project.dir,
    });

    const terminal = run.json.at(-1);
    const envelope =
      terminal !== undefined && terminal.kind === 'result' ? terminal.envelope : undefined;

    expect(run.exitCode).toBe(2);
    expect(envelope).toMatchObject({
      ok: false,
      error: {
        code: 'MIGRATION.HASH_NOT_IN_GRAPH',
        meta: { refName: 'db', resolvedHash: HASH_FROM },
      },
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Run `prisma-test migration plan` first: on an empty graph it writes the baseline migration for the db ref, and a delta to the emitted contract when the contract changed. Then run `migration new` with `--from` the contract the new migration starts at, which `prisma-test migration list` shows: without it, `migration new` starts from the db ref, where a contract that did not change leaves nothing to scaffold.',
        },
      ],
    });
    expect(await scaffoldedDirs(project)).toEqual([]);
  });

  it('repeats --config in the commands it advises for a db ref on an empty graph', async () => {
    const project = await createOfflineProject({ storageHash: HASH_TO });
    await seedDbRef({ appMigrationsDir: project.appMigrationsDir, storageHash: HASH_FROM });

    const run = await harness(project).run(
      ['migration', 'new', '--json', '--config', 'prisma.config.ts'],
      { cwd: project.dir },
    );

    const terminal = run.json.at(-1);
    const envelope =
      terminal !== undefined && terminal.kind === 'result' ? terminal.envelope : undefined;

    expect(envelope).toMatchObject({
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Run `prisma-test migration plan --config prisma.config.ts` first: on an empty graph it writes the baseline migration for the db ref, and a delta to the emitted contract when the contract changed. Then run `migration new` with `--from` the contract the new migration starts at, which `prisma-test migration list --config prisma.config.ts` shows: without it, `migration new` starts from the db ref, where a contract that did not change leaves nothing to scaffold.',
        },
      ],
    });
  });

  it('refuses a db ref that is not a graph node', async () => {
    const project = await createOfflineProject({ storageHash: HASH_TO });
    await seedMigrationPackage({
      appMigrationsDir: project.appMigrationsDir,
      dirName: '20260101T0000_initial',
      from: null,
      to: HASH_FROM,
    });
    await seedDbRef({ appMigrationsDir: project.appMigrationsDir, storageHash: HASH_OTHER });
    await mkdir(contractSnapshotDir(dirname(project.appMigrationsDir), HASH_OTHER), {
      recursive: true,
    });

    const run = await harness(project).run(['migration', 'new', '--json'], {
      cwd: project.dir,
    });

    expect(run.exitCode).toBe(2);
    expect(run.json.at(-1)).toMatchObject({
      kind: 'result',
      envelope: {
        ok: false,
        error: {
          code: 'MIGRATION.HASH_NOT_IN_GRAPH',
          summary: `The \`db\` ref points at contract \`${HASH_OTHER}\`, which is not present in your migration graph`,
          meta: {
            refName: 'db',
            resolvedHash: HASH_OTHER,
            historyEndDirectories: ['20260101T0000_initial'],
          },
        },
        nextActions: [
          {
            kind: 'run-command',
            label: 'Plan a migration to the contract the db ref points at',
            command: 'prisma-test migration plan --from 20260101T0000_initial --to db',
          },
        ],
      },
    });
  });

  it('refuses a db ref outside the graph whose contract the store lacks as migration plan does, printing no plan to it', async () => {
    const project = await createOfflineProject({ storageHash: HASH_TO });
    await seedMigrationPackage({
      appMigrationsDir: project.appMigrationsDir,
      dirName: '20260101T0000_initial',
      from: null,
      to: HASH_FROM,
    });
    await seedDbRef({ appMigrationsDir: project.appMigrationsDir, storageHash: HASH_OTHER });

    const run = await harness(project).run(['migration', 'new', '--json'], {
      cwd: project.dir,
    });

    const terminal = run.json.at(-1);
    const envelope =
      terminal !== undefined && terminal.kind === 'result' ? terminal.envelope : undefined;
    expect(run.exitCode).toBe(2);
    expect(envelope).toMatchObject({ ok: false, error: { code: 'CLI.FILE_NOT_FOUND' } });
    expect(JSON.stringify(envelope)).not.toContain('--to db');
  });

  it('matches --from against a migration target by prefix', async () => {
    const project = await createOfflineProject({ storageHash: HASH_TO });
    await seedMigrationPackage({
      appMigrationsDir: project.appMigrationsDir,
      dirName: '20260101T0000_initial',
      from: null,
      to: HASH_FROM,
    });

    const run = await harness(project).run(['migration', 'new', '--from', 'beef11', '--json'], {
      cwd: project.dir,
    });

    expect(run.exitCode).toBe(0);
    expect(run.presented?.data).toMatchObject({ from: HASH_FROM });
  });

  it('errors when --from is passed on an empty migrations directory', async () => {
    const project = await createOfflineProject({ storageHash: HASH_TO });

    const run = await harness(project).run(['migration', 'new', '--from', 'beef1', '--json'], {
      cwd: project.dir,
    });

    expect(run.exitCode).toBe(2);
    const terminal = run.json.at(-1);
    const envelope =
      terminal !== undefined && terminal.kind === 'result' ? terminal.envelope : undefined;
    expect(envelope).toMatchObject({
      ok: false,
      error: { code: 'MIGRATION.HASH_NOT_IN_GRAPH' },
    });
    expect(existsSync(project.appMigrationsDir)).toBe(false);
  });

  it('errors when --from is a prefix of several migration targets', async () => {
    const otherHash = `beef11${'2'.repeat(58)}`;
    const project = await createOfflineProject({ storageHash: HASH_TO });
    await seedMigrationPackage({
      appMigrationsDir: project.appMigrationsDir,
      dirName: '20260101T0000_initial',
      from: null,
      to: HASH_FROM,
    });
    await seedMigrationPackage({
      appMigrationsDir: project.appMigrationsDir,
      dirName: '20260102T0000_second',
      from: HASH_FROM,
      to: otherHash,
    });

    const run = await harness(project).run(['migration', 'new', '--from', 'beef11', '--json'], {
      cwd: project.dir,
    });

    expect(run.exitCode).toBe(2);
    const terminal = run.json.at(-1);
    const envelope =
      terminal !== undefined && terminal.kind === 'result' ? terminal.envelope : undefined;
    expect(envelope).toMatchObject({
      ok: false,
      error: {
        code: 'MIGRATION.REF_AMBIGUOUS',
        meta: { input: 'beef11', candidates: expect.arrayContaining([HASH_FROM, otherHash]) },
      },
    });
    expect(await scaffoldedDirs(project)).toEqual([
      '20260101T0000_initial',
      '20260102T0000_second',
    ]);
  });

  it('refuses --from "" as an empty reference, not as an absent flag', async () => {
    const otherHash = `f00d${'4'.repeat(60)}`;
    const project = await createOfflineProject({ storageHash: HASH_TO });
    await seedMigrationPackage({
      appMigrationsDir: project.appMigrationsDir,
      dirName: '20260101T0000_initial',
      from: null,
      to: HASH_FROM,
    });
    await seedMigrationPackage({
      appMigrationsDir: project.appMigrationsDir,
      dirName: '20260102T0000_second',
      from: HASH_FROM,
      to: otherHash,
    });

    const run = await harness(project).run(['migration', 'new', '--from', '', '--json'], {
      cwd: project.dir,
    });

    expect(run.exitCode).toBe(2);
    expect(run.json.at(-1)).toMatchObject({
      kind: 'result',
      envelope: { ok: false, error: { code: 'MIGRATION.REF_INVALID_FORMAT' } },
    });
  });

  it('accepts a prefix shared only by packages with the same target hash', async () => {
    const project = await createOfflineProject({ storageHash: HASH_TO });
    await seedMigrationPackage({
      appMigrationsDir: project.appMigrationsDir,
      dirName: '20260101T0000_left',
      from: null,
      to: HASH_FROM,
    });
    await seedMigrationPackage({
      appMigrationsDir: project.appMigrationsDir,
      dirName: '20260102T0000_right',
      from: HASH_TO,
      to: HASH_FROM,
    });

    const run = await harness(project).run(['migration', 'new', '--from', 'beef11', '--json'], {
      cwd: project.dir,
    });

    expect(run.exitCode).toBe(0);
    expect(run.presented?.data).toMatchObject({ from: HASH_FROM });
  });

  it('errors when --from names no known contract', async () => {
    const project = await createOfflineProject({ storageHash: HASH_TO });
    await seedMigrationPackage({
      appMigrationsDir: project.appMigrationsDir,
      dirName: '20260101T0000_initial',
      from: null,
      to: HASH_FROM,
    });

    const run = await harness(project).run(['migration', 'new', '--from', 'nope', '--json'], {
      cwd: project.dir,
    });

    expect(run.exitCode).toBe(2);
    expect(run.json.at(-1)).toMatchObject({
      kind: 'result',
      envelope: { ok: false, error: { code: 'MIGRATION.REF_NOT_FOUND' } },
    });
  });

  it('refuses when the contract already matches the db ref', async () => {
    const project = await createOfflineProject({ storageHash: HASH_TO });
    await seedMigrationPackage({
      appMigrationsDir: project.appMigrationsDir,
      dirName: '20260101T0000_initial',
      from: null,
      to: HASH_TO,
    });
    await seedDbRef({ appMigrationsDir: project.appMigrationsDir, storageHash: HASH_TO });

    const run = await harness(project).run(['migration', 'new', '--json'], {
      cwd: project.dir,
    });

    expect(run.exitCode).toBe(2);
    expect(run.json.at(-1)).toMatchObject({
      kind: 'result',
      envelope: { ok: false, error: { code: 'MIGRATION.NO_CHANGES' } },
    });
  });

  it('scaffolds on the current hash when --from names it explicitly', async () => {
    const project = await createOfflineProject({ storageHash: HASH_TO });
    await seedMigrationPackage({
      appMigrationsDir: project.appMigrationsDir,
      dirName: '20260101T0000_initial',
      from: null,
      to: HASH_TO,
    });

    const run = await harness(project).run(['migration', 'new', '--from', HASH_TO, '--json'], {
      cwd: project.dir,
    });

    expect(run.exitCode).toBe(0);
    expect(run.presented?.data).toMatchObject({ from: HASH_TO, to: HASH_TO });
  });

  it('errors when the contract has not been emitted', async () => {
    const project = await createOfflineProject({ storageHash: HASH_TO });

    const run = await harness(project, {
      overrides: {
        contract: {
          source: { format: 'typescript', inputs: [], load: async () => ({}) },
          output: join(project.dir, 'output', 'missing.json'),
          typesModule: '@acme/orm-db/contract-types',
        },
      },
    }).run(['migration', 'new', '--json'], { cwd: project.dir });

    expect(run.exitCode).toBe(2);
    expect(run.json.at(-1)).toMatchObject({
      kind: 'result',
      envelope: { ok: false, error: { code: 'CLI.FILE_NOT_FOUND' } },
    });
  });

  it('errors when the target ships no migration support', async () => {
    const project = await createOfflineProject({ storageHash: HASH_TO });

    const run = await harness(project, {
      overrides: {
        ...offlineConfig({ project, targetSupportsMigrations: false }),
      },
    }).run(['migration', 'new', '--json'], { cwd: project.dir });

    expect(run.exitCode).toBe(2);
    expect(run.json.at(-1)).toMatchObject({
      kind: 'result',
      envelope: { ok: false, error: { code: 'MIGRATION.TARGET_UNSUPPORTED' } },
    });
  });

  it('settles every error with typed next actions and no fix prose', async () => {
    const project = await createOfflineProject({ storageHash: HASH_TO });
    await seedMigrationPackage({
      appMigrationsDir: project.appMigrationsDir,
      dirName: '20260101T0000_initial',
      from: null,
      to: HASH_TO,
    });

    const run = await harness(project).run(['migration', 'new', '--json'], {
      cwd: project.dir,
    });
    const terminal = run.json.at(-1);
    const envelope =
      terminal !== undefined && terminal.kind === 'result' ? terminal.envelope : undefined;

    expect(envelope?.nextActions.length).toBeGreaterThan(0);
    expect(envelope?.ok).toBe(false);
    expect(envelope).not.toHaveProperty('error.fix');
  });
});
