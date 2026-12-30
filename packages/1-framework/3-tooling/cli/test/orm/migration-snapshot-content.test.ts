import { writeFile } from 'node:fs/promises';
import { computeStorageHash } from '@internal/contract/hashing';
import { contractSnapshotDir } from '@internal/migration-tools/contract-snapshot-store';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import { join } from 'pathe';
import { afterEach, describe, expect, it } from 'vitest';
import { BIN_COMMANDS, BIN_GROUPS } from '../../src/orm/cli';
import { checkReportOf } from '../helpers/check-findings';
import { createOrmTestCli } from '../helpers/orm-test-cli';
import {
  createOfflineProject,
  type OfflineProject,
  offlineConfig,
  removeOfflineProjects,
  seedContractSnapshot,
  seedDbRef,
  seedMigrationPackage,
} from './fixtures/offline-project';

/**
 * The one hash whose content genuinely reproduces it: the shared offline
 * fixture builds contracts whose storage is `{ storageHash, namespaces: {} }`,
 * so addressing them by this computed hash makes every seeded artifact
 * content-consistent.
 */
const GENUINE_HASH = computeStorageHash({
  storage: { namespaces: {} },
  normalizeStorage: (storage) => storage,
}) as string;

afterEach(removeOfflineProjects);

function harness(project: OfflineProject) {
  const config = offlineConfig({ project });
  const target = config['target'] as Record<string, unknown>;
  return createOrmTestCli({
    commands: BIN_COMMANDS,
    groups: BIN_GROUPS,
    orm: {
      ...config,
      target: {
        ...target,
        contractSerializer: { normalizeStorage: (storage: unknown) => storage },
      },
    },
  });
}

/** A project whose graph, snapshot store, db ref and emitted contract all sit at GENUINE_HASH. */
async function upToDateProject(): Promise<OfflineProject> {
  const project = await createOfflineProject({ storageHash: GENUINE_HASH });
  await seedMigrationPackage({
    appMigrationsDir: project.appMigrationsDir,
    dirName: '20260101T0000_initial',
    from: null,
    to: GENUINE_HASH,
  });
  await seedContractSnapshot({ migrationsDir: project.migrationsDir, storageHash: GENUINE_HASH });
  await seedDbRef({ appMigrationsDir: project.appMigrationsDir, storageHash: GENUINE_HASH });
  return project;
}

async function tamperSnapshot(project: OfflineProject): Promise<void> {
  const jsonPath = join(contractSnapshotDir(project.migrationsDir, GENUINE_HASH), 'contract.json');
  await writeFile(
    jsonPath,
    JSON.stringify({
      storage: { storageHash: GENUINE_HASH, namespaces: { sneaky: { entries: {} } } },
      formatVersion: 1,
      target: 'postgres',
      targetFamily: 'sql',
      models: {},
    }),
    'utf-8',
  );
}

describe('contract snapshot content verification', () => {
  it('plan reports a clean no-op while the snapshot store is untampered', async () => {
    const project = await upToDateProject();

    const run = await harness(project).run(['migration', 'plan', '--json'], {
      cwd: project.dir,
    });

    expect(run.exitCode).toBe(0);
    expect(run.presented?.data).toMatchObject({ noOp: true });
  });

  it('plan refuses when the snapshot content was edited under an unchanged hash field', async () => {
    const project = await upToDateProject();
    await tamperSnapshot(project);

    const run = await harness(project).run(['migration', 'plan', '--json'], {
      cwd: project.dir,
    });

    expect(run.exitCode).toBe(2);
    const envelope = run.envelope;
    expect(envelope).toMatchObject({
      ok: false,
      error: {
        code: 'MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH',
        meta: {
          storageHash: GENUINE_HASH,
          computedHash: expect.stringMatching(/^[0-9a-f]{64}$/),
        },
      },
    });
  });

  it('check reports the tampered snapshot as CHECK_SNAPSHOT_CONTENT_MISMATCH', async () => {
    const project = await upToDateProject();
    await tamperSnapshot(project);

    const run = await harness(project).run(['migration', 'check', '--json'], {
      cwd: project.dir,
    });

    expect(run.exitCode).toBe(4);
    const failure = checkReportOf(run).failures.find(
      (f) => f.code === 'MIGRATION.CHECK_SNAPSHOT_CONTENT_MISMATCH',
    );
    expect(failure).toBeDefined();
    expect(failure?.why).toContain(GENUINE_HASH);
    expect(failure?.nextActions).toEqual([
      {
        kind: 'open-url',
        label:
          'If the project was upgraded from an earlier release of Prisma 8, follow the app upgrade instructions, which rewrite every contract hash',
        url: APP_UPGRADE_GUIDES_URL,
      },
      {
        kind: 'user-choice',
        label: 'If the file was edited by hand, restore it from version control',
      },
      {
        kind: 'run-command',
        label: `Or delete migrations/snapshots/${GENUINE_HASH} and run this command, which applies any pending migrations to the database --db names, then moves the db ref to contract.json and writes the snapshot again from it`,
        command: 'prisma-test db migrate --advance-ref db --db <url>',
      },
    ]);
  });

  it('repeats --config in the command that writes a tampered snapshot again', async () => {
    const project = await upToDateProject();
    await tamperSnapshot(project);

    const run = await harness(project).run(
      ['migration', 'check', '--config', 'staging.config.ts', '--json'],
      { cwd: project.dir },
    );

    expect(JSON.stringify(run.envelope)).toContain(
      'prisma-test db migrate --advance-ref db --config staging.config.ts --db <url>',
    );
  });

  it('check passes while the snapshot store is untampered', async () => {
    const project = await upToDateProject();

    const run = await harness(project).run(['migration', 'check', '--json'], {
      cwd: project.dir,
    });

    expect(run.exitCode).toBe(0);
  });
});
