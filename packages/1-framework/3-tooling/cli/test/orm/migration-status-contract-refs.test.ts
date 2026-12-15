import stripAnsi from 'strip-ansi';
import { afterEach, describe, expect, it } from 'vitest';
import { statusHeadline } from '../helpers/status-headline';
import { removeOfflineProjects } from './fixtures/offline-project';
import {
  addAllExternalSpace,
  codesAndSeverities,
  DIR_BASE,
  DIR_HEAD,
  driverConfig,
  EXTERNAL_SPACE,
  fakeDatabase,
  HASH_BASE,
  HASH_EXTERNAL_HEAD,
  HASH_HEAD,
  HASH_UNKNOWN,
  harness,
  projectWithOneMigration,
  projectWithTwoMigrations,
  signaturesAt,
  signaturesWithExternalAtHead,
  withAllExternalExtension,
} from './fixtures/status-database';

afterEach(removeOfflineProjects);

describe('migration status with reserved contract references', () => {
  it('resolves --to @contract to the emitted contract, the same as no --to', async () => {
    const project = await projectWithOneMigration();
    const db = fakeDatabase({
      signatures: signaturesAt(HASH_HEAD),
      ledger: [{ migrationHash: project.migrationHash }],
    });
    const config = driverConfig(project, db);

    const implicit = await harness(config).run(['migration', 'status'], {
      cwd: project.dir,
    });
    const explicit = await harness(config).run(['migration', 'status', '--to', '@contract'], {
      cwd: project.dir,
    });

    expect(explicit.exitCode).toBe(0);
    expect(explicit.presented?.data).toEqual(implicit.presented?.data);
    expect(statusHeadline(explicit)).toEqual('Up to date');
    expect(explicit.presented?.data).toMatchObject({ spaces: [{ targetContract: HASH_HEAD }] });
  });

  it('targets each extension space at its own contract for --to @contract', async () => {
    const project = await projectWithOneMigration();
    await addAllExternalSpace(project);
    const db = fakeDatabase({
      signatures: signaturesWithExternalAtHead(HASH_HEAD),
      ledger: [{ migrationHash: project.migrationHash }],
    });

    const config = withAllExternalExtension(driverConfig(project, db));

    const implicit = await harness(config).run(['migration', 'status'], {
      cwd: project.dir,
    });
    const run = await harness(config).run(['migration', 'status', '--to', '@contract'], {
      cwd: project.dir,
    });

    expect(run.exitCode).toBe(0);
    expect(run.presented?.data).toEqual(implicit.presented?.data);
    expect(statusHeadline(run)).toEqual('Up to date');
    expect(run.presented?.data).toMatchObject({
      spaces: expect.arrayContaining([
        expect.objectContaining({ spaceId: 'app', targetContract: HASH_HEAD }),
        expect.objectContaining({
          spaceId: EXTERNAL_SPACE,
          currentContract: HASH_EXTERNAL_HEAD,
          targetContract: HASH_EXTERNAL_HEAD,
        }),
      ]),
    });
  });

  it('resolves --from @contract offline', async () => {
    const project = await projectWithOneMigration();
    const db = fakeDatabase();

    const run = await harness(driverConfig(project, db)).run(
      ['migration', 'status', '--from', '@contract'],
      { cwd: project.dir },
    );

    expect(run.exitCode).toBe(0);
    expect(db.counters.connections).toBe(0);
    expect(statusHeadline(run)).toEqual('Up to date');
    expect(run.presented?.data).toMatchObject({
      spaces: [{ currentContract: HASH_HEAD, targetContract: HASH_HEAD }],
    });
  });

  it('resolves --from and --to given as paths to migration directories', async () => {
    const project = await projectWithTwoMigrations();
    const db = fakeDatabase();

    const run = await harness(driverConfig(project, db)).run(
      [
        'migration',
        'status',
        '--from',
        `migrations/app/${DIR_HEAD}^`,
        '--to',
        `./migrations/app/${DIR_HEAD}/`,
        '--json',
      ],
      { cwd: project.dir },
    );

    expect(run.exitCode).toBe(0);
    expect(db.counters.connections).toBe(0);
    expect(run.presented?.data).toMatchObject({
      spaces: [{ currentContract: HASH_BASE, targetContract: HASH_HEAD }],
    });
  });

  it('resolves --to @db to the live signature and reports up to date', async () => {
    const project = await projectWithTwoMigrations();
    const db = fakeDatabase({
      signatures: signaturesAt(HASH_BASE),
      ledger: [{ migrationHash: project.baseMigrationHash }],
    });

    const run = await harness(driverConfig(project, db)).run(
      ['migration', 'status', '--to', '@db'],
      { cwd: project.dir },
    );

    expect(run.exitCode).toBe(0);
    expect(statusHeadline(run)).toEqual('Up to date');
    expect(run.presented?.data).toMatchObject({
      spaces: [{ currentContract: HASH_BASE, targetContract: HASH_BASE }],
    });
  });

  it('reports the migration pending between the live signature and --to when --from is @db', async () => {
    const project = await projectWithTwoMigrations();
    const db = fakeDatabase({
      signatures: signaturesAt(HASH_BASE),
      ledger: [{ migrationHash: project.baseMigrationHash }],
    });

    const run = await harness(driverConfig(project, db)).run(
      ['migration', 'status', '--from', '@db', '--to', DIR_HEAD],
      { cwd: project.dir },
    );

    expect(run.exitCode).toBe(0);
    expect(db.counters.connections).toBe(1);
    expect(statusHeadline(run)).toEqual(
      `1 pending — run \`prisma-test db migrate --to ${HASH_HEAD.slice(0, 12)}\``,
    );
    expect(run.presented?.data).toMatchObject({
      spaces: [
        {
          currentContract: HASH_BASE,
          targetContract: HASH_HEAD,
          migrations: expect.arrayContaining([
            expect.objectContaining({ dirName: DIR_BASE, status: 'applied' }),
            expect.objectContaining({ dirName: DIR_HEAD, status: 'pending' }),
          ]),
        },
      ],
    });
  });

  it('reads the database only for the target when --from is a hash and --to is @db', async () => {
    const project = await projectWithTwoMigrations();
    const db = fakeDatabase({
      signatures: signaturesAt(HASH_HEAD),
      ledger: [{ migrationHash: project.baseMigrationHash }],
    });

    const run = await harness(driverConfig(project, db)).run(
      ['migration', 'status', '--from', HASH_BASE, '--to', '@db', '--json'],
      { cwd: project.dir },
    );

    expect(run.exitCode).toBe(0);
    expect(db.counters.connections).toBe(1);
    expect(run.presented?.data).toMatchObject({
      spaces: [
        {
          currentContract: HASH_BASE,
          targetContract: HASH_HEAD,
          migrations: expect.not.arrayContaining([expect.objectContaining({ status: 'applied' })]),
        },
      ],
    });
  });

  it('labels the database signature @db in the tree when --from is a hash and --to is @db', async () => {
    const project = await projectWithTwoMigrations();
    const db = fakeDatabase({ signatures: signaturesAt(HASH_BASE) });

    const run = await harness(driverConfig(project, db)).run(
      ['migration', 'status', '--from', HASH_BASE, '--to', '@db'],
      { cwd: project.dir, isTty: { stdout: true, stderr: true } },
    );
    const dbLines = stripAnsi(run.stderr)
      .split('\n')
      .filter((line) => line.includes('@db'));

    expect(run.exitCode).toBe(0);
    expect(dbLines).toHaveLength(1);
    expect(dbLines[0]).toContain(HASH_BASE.slice(0, 7));
  });

  it('labels the empty node @db when --to @db reads a database with no signature', async () => {
    const project = await projectWithTwoMigrations();
    const db = fakeDatabase();

    const run = await harness(driverConfig(project, db)).run(
      ['migration', 'status', '--to', '@db'],
      {
        cwd: project.dir,
        isTty: { stdout: true, stderr: true },
      },
    );
    const dbLines = stripAnsi(run.stderr)
      .split('\n')
      .filter((line) => line.includes('@db'));

    expect(run.exitCode).toBe(0);
    expect(dbLines).toHaveLength(1);
    expect(dbLines[0]).toContain('∅');
  });

  it('reports no path when --from @contract is ahead of the database named by --to @db', async () => {
    const project = await projectWithTwoMigrations();
    const db = fakeDatabase({
      signatures: signaturesAt(HASH_BASE),
      ledger: [{ migrationHash: project.baseMigrationHash }],
    });

    const run = await harness(driverConfig(project, db)).run(
      ['migration', 'status', '--from', '@contract', '--to', '@db'],
      { cwd: project.dir },
    );

    expect(run.exitCode).toBe(0);
    expect(statusHeadline(run)).toEqual(
      `No migration path from the --from contract (${HASH_HEAD.slice(0, 12)}) to the target (${HASH_BASE.slice(0, 12)}). Run \`prisma-test migration plan --from ${HASH_HEAD} --to ${HASH_BASE} --name <name>\` to author one, or pass \`--to <contract>\` to pick a reachable target.`,
    );
  });

  it('warns when --to @db reads a signature outside the graph and --from is a hash', async () => {
    const project = await projectWithTwoMigrations();
    const db = fakeDatabase({ signatures: signaturesAt(HASH_UNKNOWN) });

    const run = await harness(driverConfig(project, db)).run(
      ['migration', 'status', '--from', HASH_BASE, '--to', '@db'],
      { cwd: project.dir },
    );

    expect(run.exitCode).toBe(0);
    expect(codesAndSeverities(run.presented?.diagnostics ?? [])).toEqual([
      { code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH', severity: 'warn' },
    ]);
    expect(statusHeadline(run)).toEqual(
      `The database's contract signature ${HASH_UNKNOWN.slice(0, 12)} is not in the on-disk migration graph`,
    );
  });

  it('errors with the connection-required envelope for --to @db without a connection', async () => {
    const project = await projectWithOneMigration();
    const config = driverConfig(project);

    const run = await harness({ ...config, db: undefined }).run(
      ['migration', 'status', '--from', HASH_HEAD, '--to', '@db', '--json'],
      { cwd: project.dir },
    );

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: {
        code: 'CONFIG.DB_CONNECTION_REQUIRED',
        why: expect.stringContaining('@db'),
        meta: { missingFlags: ['--db'] },
        nextActions: [
          expect.objectContaining({
            label: expect.stringContaining(
              `migration status --from ${HASH_HEAD} --to @db --db $DATABASE_URL`,
            ),
          }),
        ],
      },
    });
  });

  it('errors with the connection-required envelope for --from @db without a connection', async () => {
    const project = await projectWithOneMigration();
    const config = driverConfig(project);

    const run = await harness({ ...config, db: undefined }).run(
      ['migration', 'status', '--from', '@db', '--json'],
      { cwd: project.dir },
    );

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: { code: 'CONFIG.DB_CONNECTION_REQUIRED', meta: { missingFlags: ['--db'] } },
    });
  });
});
