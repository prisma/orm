import { writeRef } from '@internal/migration-tools/refs';
import { join } from 'pathe';
import { afterEach, describe, expect, it } from 'vitest';
import { resultMatchingOutputSchema } from '../helpers/output-schema';
import {
  contractJson,
  createOfflineProject,
  dataOp,
  removeOfflineProjects,
  seedContractSnapshot,
  seedMigrationPackage,
} from './fixtures/offline-project';
import {
  driverConfig,
  EXTERNAL_SPACE,
  fakeDatabase,
  HASH_BASE,
  HASH_EXTERNAL_HEAD,
  HASH_HEAD,
  harness,
} from './fixtures/status-database';

afterEach(removeOfflineProjects);

interface StatusResult {
  readonly spaces: readonly {
    readonly spaceId: string;
    readonly state: string;
    readonly migrations: readonly { readonly dirName: string; readonly status?: string }[];
  }[];
}

function statusesBySpace(result: unknown) {
  return (result as StatusResult).spaces.map(({ spaceId, state, migrations }) => ({
    spaceId,
    state,
    migrations: Object.fromEntries(migrations.map(({ dirName, status }) => [dirName, status])),
  }));
}

/** A project with an extension space at its head whose head ref requires `ext-backfill`, its migrations seeded by `seed`. */
async function extensionAtHeadLacking(
  seed: (extensionDir: string) => Promise<readonly { readonly migrationHash: string }[]>,
) {
  const project = await createOfflineProject({ storageHash: HASH_HEAD });
  const appInit = await seedMigrationPackage({
    appMigrationsDir: project.appMigrationsDir,
    dirName: '20260101T0000_initial',
    from: null,
    to: HASH_HEAD,
  });
  const extensionDir = join(project.migrationsDir, EXTERNAL_SPACE);
  const applied = [appInit, ...(await seed(extensionDir))];
  await seedContractSnapshot({
    migrationsDir: project.migrationsDir,
    storageHash: HASH_EXTERNAL_HEAD,
  });
  await writeRef(join(extensionDir, 'refs'), 'head', {
    hash: HASH_EXTERNAL_HEAD,
    invariants: ['ext-backfill'],
  });
  const db = fakeDatabase({
    signatures: new Map([
      ['app', { storageHash: HASH_HEAD, invariants: [] }],
      [EXTERNAL_SPACE, { storageHash: HASH_EXTERNAL_HEAD, invariants: [] }],
    ]),
    ledger: applied.map(({ migrationHash }) => ({ migrationHash })),
  });
  const config = {
    ...driverConfig(project, db),
    extensions: [
      {
        kind: 'extension',
        id: EXTERNAL_SPACE,
        familyId: 'sql',
        targetId: 'postgres',
        version: '1.0.0',
        create: () => ({}),
        contractSpace: {
          contractJson: contractJson(HASH_EXTERNAL_HEAD),
          headRef: { hash: HASH_EXTERNAL_HEAD, invariants: ['ext-backfill'] },
          migrations: [],
        },
      },
    ],
  };
  return { project, config };
}

describe('migration status marks pending the route db migrate takes', () => {
  it('marks pending a migration on the route that the ledger records, as after a rollback', async () => {
    const project = await createOfflineProject({ storageHash: HASH_HEAD });
    const seed = (dirName: string, from: string | null, to: string) =>
      seedMigrationPackage({ appMigrationsDir: project.appMigrationsDir, dirName, from, to });
    const base = await seed('20260101T0000_base', null, HASH_BASE);
    const head = await seed('20260102T0000_head', HASH_BASE, HASH_HEAD);
    const rollback = await seedMigrationPackage({
      appMigrationsDir: project.appMigrationsDir,
      dirName: '20260103T0000_rollback',
      from: HASH_HEAD,
      to: HASH_BASE,
    });
    const db = fakeDatabase({
      signatures: new Map([['app', { storageHash: HASH_BASE, invariants: [] }]]),
      ledger: [
        { migrationHash: base.migrationHash },
        { migrationHash: head.migrationHash },
        { migrationHash: rollback.migrationHash },
      ],
    });

    const run = await harness(driverConfig(project, db)).run(['migration', 'status', '--json'], {
      cwd: project.dir,
    });

    expect(statusesBySpace(resultMatchingOutputSchema('migration status', run.envelope))).toEqual([
      {
        spaceId: 'app',
        state: 'pending',
        migrations: {
          '20260101T0000_base': 'applied',
          '20260102T0000_head': 'pending',
          '20260103T0000_rollback': 'applied',
        },
      },
    ]);
  });

  it('marks pending the data-only migration of an extension at its head whose signature lacks an invariant its head ref requires', async () => {
    const { project, config } = await extensionAtHeadLacking(async (extensionDir) => {
      const init = await seedMigrationPackage({
        appMigrationsDir: extensionDir,
        dirName: '20260101T0000_ext_init',
        from: null,
        to: HASH_EXTERNAL_HEAD,
      });
      await seedMigrationPackage({
        appMigrationsDir: extensionDir,
        dirName: '20260102T0000_ext_backfill',
        from: HASH_EXTERNAL_HEAD,
        to: HASH_EXTERNAL_HEAD,
        ops: [dataOp('ext-backfill')],
      });
      return [init];
    });

    const run = await harness(config).run(
      ['migration', 'status', '--space', EXTERNAL_SPACE, '--json'],
      { cwd: project.dir },
    );

    expect(statusesBySpace(resultMatchingOutputSchema('migration status', run.envelope))).toEqual([
      {
        spaceId: EXTERNAL_SPACE,
        state: 'pending',
        migrations: {
          '20260101T0000_ext_init': 'applied',
          '20260102T0000_ext_backfill': 'pending',
        },
      },
    ]);
  });
  it('refuses as db migrate does when no route provides what an extension at its head requires', async () => {
    const { project, config } = await extensionAtHeadLacking(async (extensionDir) => {
      const init = await seedMigrationPackage({
        appMigrationsDir: extensionDir,
        dirName: '20260101T0000_ext_init',
        from: null,
        to: HASH_EXTERNAL_HEAD,
      });
      await seedMigrationPackage({
        appMigrationsDir: extensionDir,
        dirName: '20260102T0000_ext_side',
        from: null,
        to: HASH_BASE,
        ops: [dataOp('ext-backfill')],
      });
      return [init];
    });
    await writeRef(join(project.appMigrationsDir, 'refs'), 'prod', {
      hash: HASH_HEAD,
      invariants: [],
    });

    const status = await harness(config).run(
      ['migration', 'status', '--to', 'prod', '--space', EXTERNAL_SPACE, '--json'],
      { cwd: project.dir },
    );
    // The error db migrate gives for the same space: `unsatisfiableSpaceFailure` builds it with
    // `errorExtensionNoInvariantPath` from the same pathfinder outcome.
    expect(status.envelope).toMatchObject({
      ok: false,
      exitCode: 2,
      error: {
        code: 'MIGRATION.NO_INVARIANT_PATH',
        summary: `The migrations of extension space "${EXTERNAL_SPACE}" have no path that provides every data change the extension requires`,
        why: `Extension space "${EXTERNAL_SPACE}" requires data changes its contract signature does not record: "ext-backfill". No path through its migrations from the contract its signature names ("${HASH_EXTERNAL_HEAD}") provides them. The migrations of extension space "${EXTERNAL_SPACE}" come with the extension.`,
        nextActions: [
          {
            kind: 'user-choice',
            label: 'Install a version of the extension whose migrations provide these data changes',
          },
          {
            kind: 'run-command',
            label: `List the migrations of extension space "${EXTERNAL_SPACE}"`,
            command: `prisma-test migration list --space ${EXTERNAL_SPACE}`,
          },
          {
            kind: 'run-command',
            label: 'Then run db migrate again',
            command: 'prisma-test db migrate --to prod',
          },
        ],
        meta: {
          spaceId: EXTERNAL_SPACE,
          fromHash: HASH_EXTERNAL_HEAD,
          targetHash: HASH_EXTERNAL_HEAD,
          required: ['ext-backfill'],
          missing: ['ext-backfill'],
          providedBy: [{ invariantId: 'ext-backfill', migrations: ['20260102T0000_ext_side'] }],
          structuralPath: [],
        },
      },
    });
  });

  it('reports the application space before an extension space when neither has a route, as db migrate does', async () => {
    const { project, config } = await extensionAtHeadLacking(async (extensionDir) => {
      const init = await seedMigrationPackage({
        appMigrationsDir: extensionDir,
        dirName: '20260101T0000_ext_init',
        from: null,
        to: HASH_EXTERNAL_HEAD,
      });
      await seedMigrationPackage({
        appMigrationsDir: extensionDir,
        dirName: '20260102T0000_ext_side',
        from: null,
        to: HASH_BASE,
        ops: [dataOp('ext-backfill')],
      });
      return [init];
    });
    await seedMigrationPackage({
      appMigrationsDir: project.appMigrationsDir,
      dirName: '20260102T0000_app_side',
      from: null,
      to: HASH_BASE,
      ops: [dataOp('app-backfill')],
    });
    await writeRef(join(project.appMigrationsDir, 'refs'), 'prod', {
      hash: HASH_HEAD,
      invariants: ['app-backfill'],
    });

    const status = await harness(config).run(['migration', 'status', '--to', 'prod', '--json'], {
      cwd: project.dir,
    });

    expect(status.envelope).toMatchObject({
      ok: false,
      error: { code: 'MIGRATION.NO_INVARIANT_PATH', meta: { spaceId: 'app' } },
    });
  });
});
