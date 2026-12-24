import { readFile, rm, writeFile } from 'node:fs/promises';
import { writeOpsSource } from '@internal/migration-tools/migration-writing';
import { ok } from '@internal/utils/result';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildProject,
  C1,
  C2,
  EMPTY,
  harness,
  mocks,
  ormConfig,
  removeMigrateShowProjects,
  resetMigrateShowMocks,
  writePkg,
} from './fixtures/migrate-show-project';

afterEach(removeMigrateShowProjects);
beforeEach(resetMigrateShowMocks);

function errorCodeOf(stdout: string): unknown {
  return JSON.parse(stdout).error?.code;
}

/** Runs `db migrate` with `argv`, then its dry run, and gives each one's exit code and error code. */
async function runAndDryRun(
  cwd: string,
  argv: readonly string[],
  config: Record<string, unknown> = ormConfig(cwd),
) {
  const cli = harness(config);
  const run = await cli.run(['db', 'migrate', ...argv, '--json'], { cwd });
  const dryRun = await cli.run(['db', 'migrate', '--dry-run', ...argv, '--json'], { cwd });
  return {
    run: { exitCode: run.exitCode, code: errorCodeOf(run.stdout) },
    dryRun: { exitCode: dryRun.exitCode, code: errorCodeOf(dryRun.stdout) },
    migrated: mocks.migrate.mock.calls.length,
  };
}

describe('db migrate --dry-run refuses what db migrate refuses before it runs any operation', () => {
  it('refuses a project whose emitted contract is missing', async () => {
    const cwd = await buildProject();
    await rm(join(cwd, 'contract.json'));

    expect(await runAndDryRun(cwd, [])).toEqual({
      run: { exitCode: 2, code: 'CLI.FILE_NOT_FOUND' },
      dryRun: { exitCode: 2, code: 'CLI.FILE_NOT_FOUND' },
      migrated: 0,
    });
  });

  it('refuses an emitted contract the family cannot read', async () => {
    const cwd = await buildProject();
    const config = ormConfig(cwd);
    const family = config['family'] as Record<string, unknown>;
    const refusing = {
      ...config,
      family: {
        ...family,
        create: () => ({
          deserializeContract: () => {
            throw new Error('not a contract this family reads');
          },
          storageNameOf: () => '',
          accessChangesOf: () => [],
        }),
      },
    };

    expect(await runAndDryRun(cwd, [], refusing)).toEqual({
      run: { exitCode: 2, code: 'CONTRACT.VALIDATION_FAILED' },
      dryRun: { exitCode: 2, code: 'CONTRACT.VALIDATION_FAILED' },
      migrated: 0,
    });
  });

  it('refuses a target without migrations', async () => {
    const cwd = await buildProject();
    const config = ormConfig(cwd);
    const { migrations: _, ...target } = config['target'] as Record<string, unknown>;

    expect(await runAndDryRun(cwd, [], { ...config, target })).toEqual({
      run: { exitCode: 2, code: 'MIGRATION.TARGET_UNSUPPORTED' },
      dryRun: { exitCode: 2, code: 'MIGRATION.TARGET_UNSUPPORTED' },
      migrated: 0,
    });
  });

  it('asks for a database before it reads the contract, as the run does', async () => {
    const cwd = await buildProject();
    const config = ormConfig(cwd);
    const { migrations: _, ...target } = config['target'] as Record<string, unknown>;
    const { db: __, ...withoutDatabase } = config;

    expect(await runAndDryRun(cwd, [], { ...withoutDatabase, target })).toEqual({
      run: { exitCode: 2, code: 'CONFIG.DB_CONNECTION_REQUIRED' },
      dryRun: { exitCode: 2, code: 'CONFIG.DB_CONNECTION_REQUIRED' },
      migrated: 0,
    });
  });

  it('asks for a driver when a connection is set and the driver is not, as the run does', async () => {
    const cwd = await buildProject();
    const { driver: _, ...withoutDriver } = ormConfig(cwd);

    expect(await runAndDryRun(cwd, [], withoutDriver)).toEqual({
      run: { exitCode: 2, code: 'CONFIG.DRIVER_REQUIRED' },
      dryRun: { exitCode: 2, code: 'CONFIG.DRIVER_REQUIRED' },
      migrated: 0,
    });
  });

  it('refuses a --to whose stored contract is missing before it reads the migrations to apply', async () => {
    const cwd = await buildProject();
    mocks.readAllSignatures.mockResolvedValue(
      new Map([['app', { storageHash: C1, invariants: [], meta: {} }]]),
    );
    const appDir = join(cwd, 'migrations', 'app');
    const unfilled = `20260101_100000_${C2.slice(7, 13)}`;
    await rm(join(appDir, unfilled), { recursive: true });
    await writePkg(
      appDir,
      { from: C1, to: C2, providedInvariants: [], createdAt: '2026-01-01T10:01:00.000Z' },
      [],
    );
    await writeFile(
      join(appDir, unfilled, 'migration.ts'),
      "import { placeholder } from '@prisma/orm/migration';\nexport default placeholder('backfill');\n",
    );
    await rm(join(cwd, 'migrations', 'snapshots', C2), { recursive: true });

    expect(await runAndDryRun(cwd, ['--to', C2, '--no-advance-ref'])).toEqual({
      run: { exitCode: 2, code: 'CLI.FILE_NOT_FOUND' },
      dryRun: { exitCode: 2, code: 'CLI.FILE_NOT_FOUND' },
      migrated: 0,
    });
  });

  it('refuses a migration whose files disagree with each other', async () => {
    const cwd = await buildProject();
    const appDir = join(cwd, 'migrations', 'app');
    await rm(join(appDir, `20260101_100000_${C1.slice(7, 13)}`), { recursive: true });
    await writePkg(appDir, {
      from: EMPTY,
      to: C1,
      providedInvariants: ['inv-a'],
      createdAt: '2026-01-01T10:00:00.000Z',
    });

    expect(await runAndDryRun(cwd, [])).toEqual({
      run: { exitCode: 2, code: 'MIGRATION.CONTRACT_SPACE_VIOLATION' },
      dryRun: { exitCode: 2, code: 'MIGRATION.CONTRACT_SPACE_VIOLATION' },
      migrated: 0,
    });
  });

  it('refuses a --to whose stored contract is missing', async () => {
    const cwd = await buildProject();
    mocks.readAllSignatures.mockResolvedValue(
      new Map([['app', { storageHash: C1, invariants: [], meta: {} }]]),
    );
    await rm(join(cwd, 'migrations', 'snapshots', C2), { recursive: true });

    expect(await runAndDryRun(cwd, ['--to', C2])).toEqual({
      run: { exitCode: 2, code: 'CLI.FILE_NOT_FOUND' },
      dryRun: { exitCode: 2, code: 'CLI.FILE_NOT_FOUND' },
      migrated: 0,
    });
  });

  it('refuses a ref it would advance to a contract it cannot store', async () => {
    const cwd = await buildProject();
    await rm(join(cwd, 'migrations', 'snapshots', C2), { recursive: true });
    const config = ormConfig(cwd);
    const { typesModule: _, ...contract } = config['contract'] as Record<string, unknown>;
    const withoutTypesModule = { ...config, contract };

    expect(await runAndDryRun(cwd, ['--advance-ref', 'db'], withoutTypesModule)).toEqual({
      run: { exitCode: 2, code: 'CONFIG.CONTRACT_TYPES_MODULE_MISSING' },
      dryRun: { exitCode: 2, code: 'CONFIG.CONTRACT_TYPES_MODULE_MISSING' },
      migrated: 0,
    });
  });
});

describe('db migrate --dry-run and a migration.ts that changed since ops.json was written', () => {
  /** Edits the `migration.ts` of the migration to `hash` after its `ops.json` was written from it. */
  async function editMigrationTo(cwd: string, hash: string): Promise<void> {
    const dir = join(cwd, 'migrations', 'app', `20260101_100000_${hash.slice(7, 13)}`);
    const { migrationHash } = JSON.parse(await readFile(join(dir, 'migration.json'), 'utf-8'));
    await writeOpsSource(dir, { migrationHash, migrationTs: 'export default [a()];\n' });
    await writeFile(join(dir, 'migration.ts'), 'export default [a(), b()];\n');
  }
  const dryRun = async (cwd: string) => {
    const run = await harness(ormConfig(cwd)).run(['db', 'migrate', '--dry-run', '--json'], {
      cwd,
    });
    return { exitCode: run.exitCode, code: errorCodeOf(run.stdout) };
  };

  beforeEach(() => {
    mocks.readAllSignatures.mockResolvedValue(
      new Map([['app', { storageHash: C1, invariants: [], meta: {} }]]),
    );
  });

  it('refuses it when the run would apply the migration', async () => {
    const cwd = await buildProject();
    await editMigrationTo(cwd, C2);
    expect(await dryRun(cwd)).toEqual({ exitCode: 2, code: 'MIGRATION.OPS_OUT_OF_DATE' });
  });

  it('does not look at a migration the database has applied', async () => {
    const cwd = await buildProject();
    await editMigrationTo(cwd, C1);
    expect(await dryRun(cwd)).toEqual({ exitCode: 0, code: undefined });
  });
});

describe('db migrate --dry-run reads --to @contract as the run does', () => {
  it('previews the emitted contract without its stored snapshot', async () => {
    const cwd = await buildProject();
    mocks.readAllSignatures.mockResolvedValue(
      new Map([['app', { storageHash: C2, invariants: [], meta: {} }]]),
    );
    await rm(join(cwd, 'migrations', 'snapshots', C2), { recursive: true });
    mocks.migrate.mockResolvedValue(
      ok({
        migrationsApplied: 0,
        signature: { storageHash: C2 },
        applied: [],
        summary: 'Already up to date',
        perSpace: [],
      }),
    );

    expect(await runAndDryRun(cwd, ['--to', '@contract', '--no-advance-ref'])).toEqual({
      run: { exitCode: 0, code: undefined },
      dryRun: { exitCode: 0, code: undefined },
      migrated: 1,
    });
  });
});
