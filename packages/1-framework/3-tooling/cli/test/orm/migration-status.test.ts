import { rm, writeFile } from 'node:fs/promises';
import {
  errorDatabasePoliciesReadFailed,
  errorSignatureRowCorrupt,
} from '@internal/errors/execution';
import { writeRef } from '@internal/migration-tools/refs';
import { join } from 'pathe';
import stripAnsi from 'strip-ansi';
import { afterEach, describe, expect, it } from 'vitest';
import { resultMatchingOutputSchema } from '../helpers/output-schema';
import { statusHeadline } from '../helpers/status-headline';
import {
  createOfflineProject,
  dataOp,
  invariantOp,
  removeOfflineProjects,
  seedMigrationPackage,
} from './fixtures/offline-project';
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

describe('migration status', () => {
  it('settles as a completed envelope carrying each space, in a result its published schema describes', async () => {
    const project = await projectWithOneMigration();
    const db = fakeDatabase({
      signatures: signaturesAt(HASH_HEAD),
      ledger: [{ migrationHash: project.migrationHash }],
    });

    const run = await harness(driverConfig(project, db)).run(['migration', 'status', '--json'], {
      cwd: project.dir,
    });

    expect(run.exitCode).toBe(0);
    expect(run.envelope).toMatchObject({ ok: true, exitCode: 0, diagnostics: [] });
    expect(resultMatchingOutputSchema('migration status', run.envelope)).toEqual({
      spaces: [
        {
          spaceId: 'app',
          origin: 'signed',
          state: 'up-to-date',
          currentContract: HASH_HEAD,
          targetContract: HASH_HEAD,
          migrations: [
            {
              dirName: expect.any(String),
              migrationHash: project.migrationHash,
              to: HASH_HEAD,
              createdAt: expect.any(String),
              providedInvariants: [],
              operationCount: expect.any(Number),
              refs: expect.any(Array),
              status: 'applied',
            },
          ],
        },
      ],
      policies: {
        change: ['migrate', 'reconcile'],
        dataProtection: {
          dataLoss: 'data-loss-with-consent',
          accessWidening: 'access-widening-with-consent',
        },
      },
    });
  });

  it('records an unreadable contract as a warn diagnostic and still exits 0', async () => {
    const project = await projectWithOneMigration();
    await rm(project.contractPath);
    const db = fakeDatabase({ signatures: signaturesAt(HASH_HEAD) });

    const run = await harness(driverConfig(project, db)).run(['migration', 'status', '--json'], {
      cwd: project.dir,
    });

    expect(run.exitCode).toBe(0);
    expect(codesAndSeverities(run.presented?.diagnostics ?? [])).toEqual([
      { code: 'CONTRACT.UNREADABLE', severity: 'warn' },
    ]);
    expect(run.envelope).toMatchObject({
      ok: true,
      exitCode: 0,
      diagnostics: [{ code: 'CONTRACT.UNREADABLE' }],
    });
  });

  it('records a signature outside the graph as a warn diagnostic and still exits 0', async () => {
    const project = await projectWithOneMigration();
    const db = fakeDatabase({ signatures: signaturesAt(HASH_UNKNOWN) });

    const run = await harness(driverConfig(project, db)).run(['migration', 'status'], {
      cwd: project.dir,
    });

    expect(run.exitCode).toBe(0);
    expect(codesAndSeverities(run.presented?.diagnostics ?? [])).toEqual([
      { code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH', severity: 'warn' },
    ]);
    expect(run.presented?.diagnostics.at(0)).toMatchObject({ meta: { spaceId: 'app' } });
    expect(statusHeadline(run)).toEqual(
      `The database's contract signature ${HASH_UNKNOWN.slice(0, 12)} is not in the on-disk migration graph`,
    );
  });

  it('warns when the signature equals the emitted contract but no migration ends there', async () => {
    const project = await createOfflineProject({ storageHash: HASH_HEAD });
    await seedMigrationPackage({
      appMigrationsDir: project.appMigrationsDir,
      dirName: DIR_BASE,
      from: null,
      to: HASH_BASE,
    });
    const db = fakeDatabase({ signatures: signaturesAt(HASH_HEAD) });

    const run = await harness(driverConfig(project, db)).run(['migration', 'status'], {
      cwd: project.dir,
    });

    expect(run.exitCode).toBe(0);
    expect(codesAndSeverities(run.presented?.diagnostics ?? [])).toEqual([
      { code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH', severity: 'warn' },
    ]);
    expect(statusHeadline(run)).toEqual(
      `The database's contract signature ${HASH_HEAD.slice(0, 12)} is not in the on-disk migration graph`,
    );
    expect(run.presented?.data).toMatchObject({
      spaces: [{ currentContract: HASH_HEAD, targetContract: HASH_HEAD }],
    });
  });

  it.each([
    { case: 'the merged contract is not planned', continues: false },
    { case: 'a migration already continues from the database', continues: true },
  ])(
    'plans to the emitted contract, not to the ref, when the database and the ref are on two branches and $case',
    async ({ continues }) => {
      const project = await createOfflineProject({ storageHash: HASH_HEAD });
      const own = 'c'.repeat(64);
      const waitingList = 'd'.repeat(64);
      const migrations = [
        { dirName: DIR_BASE, from: null, to: HASH_BASE },
        { dirName: '20260201T0000_waiting_list', from: HASH_BASE, to: waitingList },
        { dirName: '20260202T0000_own', from: HASH_BASE, to: own },
        ...(continues
          ? [{ dirName: '20260203T0000_own_again', from: waitingList, to: HASH_HEAD }]
          : []),
      ];
      for (const migration of migrations) {
        await seedMigrationPackage({ appMigrationsDir: project.appMigrationsDir, ...migration });
      }
      await writeRef(join(project.appMigrationsDir, 'refs'), 'production', {
        hash: own,
        invariants: [],
      });
      const db = fakeDatabase({ signatures: signaturesAt(waitingList) });

      const run = await harness(driverConfig(project, db)).run(
        ['migration', 'status', '--to', 'production'],
        { cwd: project.dir },
      );

      const plan = `\`prisma-test migration plan --from ${continues ? HASH_HEAD : waitingList} --name <name>\``;
      const mayBeOnDisk = continues
        ? ' (if the plan finds no changes, the migration is already on disk, so use the newest one)'
        : '';
      expect(statusHeadline(run)).toEqual(
        `No migration path from the database state (${waitingList.slice(0, 12)}) to the target (${own.slice(0, 12)} via \`production\`). The database and the target each have migrations the other lacks. If \`production\` does not deploy to this database, change nothing, and check \`--db\`. If it does: put both sides' changes in the contract source, run \`prisma-test contract emit\`, then plan again with ${plan}${mayBeOnDisk}, and point the ref at it with \`prisma-test migration ref set production <new migration>\`, or pass \`--to <contract>\` to pick a reachable target.`,
      );
    },
  );

  it('plans on top, not back to the ref, when the database has already passed the contract the ref names', async () => {
    const project = await createOfflineProject({ storageHash: HASH_HEAD });
    const waitingList = 'd'.repeat(64);
    for (const migration of [
      { dirName: DIR_BASE, from: null, to: HASH_BASE },
      { dirName: '20260201T0000_waiting_list', from: HASH_BASE, to: waitingList },
    ]) {
      await seedMigrationPackage({ appMigrationsDir: project.appMigrationsDir, ...migration });
    }
    await writeRef(join(project.appMigrationsDir, 'refs'), 'production', {
      hash: HASH_BASE,
      invariants: [],
    });
    const db = fakeDatabase({ signatures: signaturesAt(waitingList) });

    const run = await harness(driverConfig(project, db)).run(
      ['migration', 'status', '--to', 'production'],
      { cwd: project.dir },
    );

    expect(statusHeadline(run)).toEqual(
      `No migration path from the database state (${waitingList.slice(0, 12)}) to the target (${HASH_BASE.slice(0, 12)} via \`production\`). The database has already passed the target. If \`production\` does not deploy to this database, change nothing, and check \`--db\`. If it does: put what you want to deploy in the contract source, run \`prisma-test contract emit\`, then plan again with \`prisma-test migration plan --from ${waitingList} --name <name>\` (if the plan finds no changes, go on to the ref), and point the ref at it, or at a later migration that is already on disk, with \`prisma-test migration ref set production <new migration>\`, or pass \`--to <contract>\` to pick a reachable target.`,
    );
  });

  it('does not say to point the db ref, which records where the database is, at the new migration', async () => {
    const project = await createOfflineProject({ storageHash: HASH_HEAD });
    const own = 'c'.repeat(64);
    const waitingList = 'd'.repeat(64);
    for (const migration of [
      { dirName: DIR_BASE, from: null, to: HASH_BASE },
      { dirName: '20260201T0000_waiting_list', from: HASH_BASE, to: waitingList },
      { dirName: '20260202T0000_own', from: HASH_BASE, to: own },
    ]) {
      await seedMigrationPackage({ appMigrationsDir: project.appMigrationsDir, ...migration });
    }
    await writeRef(join(project.appMigrationsDir, 'refs'), 'db', { hash: own, invariants: [] });
    const db = fakeDatabase({ signatures: signaturesAt(waitingList) });

    const run = await harness(driverConfig(project, db)).run(
      ['migration', 'status', '--to', 'db'],
      { cwd: project.dir },
    );

    expect(statusHeadline(run)).toEqual(
      expect.stringContaining('The database and the target each have migrations the other lacks.'),
    );
    expect(statusHeadline(run)).not.toEqual(expect.stringContaining('ref set'));
    expect(statusHeadline(run)).not.toEqual(expect.stringContaining('does not deploy to'));
  });

  it('says to repair a migration the database applied that could not be read, not that this checkout lacks it', async () => {
    const project = await createOfflineProject({ storageHash: HASH_HEAD });
    for (const migration of [
      { dirName: DIR_BASE, from: null, to: HASH_BASE },
      { dirName: DIR_HEAD, from: HASH_BASE, to: HASH_HEAD },
    ]) {
      await seedMigrationPackage({ appMigrationsDir: project.appMigrationsDir, ...migration });
    }
    await writeFile(join(project.appMigrationsDir, DIR_HEAD, 'migration.json'), '{');
    const row = (migrationName: string, from: string | null, to: string) => ({
      space: 'app',
      migrationName,
      migrationHash: `sha256:${migrationName}`,
      from,
      to,
      appliedAt: new Date(0),
      operationCount: 1,
    });
    const db = fakeDatabase({
      signatures: signaturesAt(HASH_HEAD),
      ledger: [row(DIR_BASE, null, HASH_BASE), row(DIR_HEAD, HASH_BASE, HASH_HEAD)],
    });

    const run = await harness(driverConfig(project, db)).run(['migration', 'status'], {
      cwd: project.dir,
    });

    expect(
      run.presented?.diagnostics.find(({ code }) => code === 'MIGRATION.SIGNATURE_NOT_IN_GRAPH'),
    ).toMatchObject({
      summary: 'The database is at a contract that is not in the migration graph',
      why: expect.stringContaining(`${DIR_HEAD}, which is on disk but could not be read.`),
      nextActions: [{ label: expect.stringContaining('Repair the migration') }],
    });
  });

  it('stays quiet when the app space has no migrations and the signature is the emitted contract', async () => {
    const project = await createOfflineProject({ storageHash: HASH_HEAD });
    const db = fakeDatabase({ signatures: signaturesAt(HASH_HEAD) });

    const run = await harness(driverConfig(project, db)).run(['migration', 'status'], {
      cwd: project.dir,
      isTty: { stdout: true },
    });

    expect(run.exitCode).toBe(0);
    expect(run.presented?.diagnostics ?? []).toEqual([]);
    expect(statusHeadline(run)).toEqual('No migrations found');
    expect(run.presented?.presentation.human.at(-1)).toEqual({
      kind: 'summary',
      status: 'ok',
      text: 'No migrations found',
    });
  });

  it('names the database in the db sign that adopts a database with no signature, when given --db', async () => {
    const project = await createOfflineProject({ storageHash: HASH_HEAD });

    const run = await harness(driverConfig(project, fakeDatabase())).run(
      ['migration', 'status', '--db', 'postgres://other/db'],
      { cwd: project.dir, isTty: { stdout: true } },
    );

    expect(statusHeadline(run)).toEqual(
      expect.stringContaining(
        'record it with `prisma-test db sign --db <url>`, then plan from there',
      ),
    );
  });

  it('offers no db sign to adopt a database with no signature whose change policy permits only migrations', async () => {
    const project = await createOfflineProject({ storageHash: HASH_HEAD });
    const db = fakeDatabase({ config: { policies: { change: ['migrate'] } } });

    const run = await harness(driverConfig(project, db)).run(['migration', 'status'], {
      cwd: project.dir,
    });

    const document = JSON.stringify(run.presented);
    expect(document).toContain(
      "This database's change policy permits only migrations, so `db sign` cannot adopt it: if it is not empty, report it to whoever owns the database",
    );
    expect(document).not.toContain('db sign --db');
  });

  it('warns when the app space has no migrations and the signature is another contract', async () => {
    const project = await createOfflineProject({ storageHash: HASH_HEAD });
    const db = fakeDatabase({ signatures: signaturesAt(HASH_UNKNOWN) });

    const run = await harness(driverConfig(project, db)).run(['migration', 'status', '--json'], {
      cwd: project.dir,
    });

    expect(run.exitCode).toBe(0);
    expect(codesAndSeverities(run.presented?.diagnostics ?? [])).toEqual([
      { code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH', severity: 'warn' },
    ]);
  });

  it('stays quiet about an all-external extension space whose signature is at its head', async () => {
    const project = await projectWithOneMigration();
    await addAllExternalSpace(project);
    const db = fakeDatabase({
      signatures: signaturesWithExternalAtHead(HASH_HEAD),
      ledger: [{ migrationHash: project.migrationHash }],
    });

    const run = await harness(withAllExternalExtension(driverConfig(project, db))).run(
      ['migration', 'status'],
      { cwd: project.dir },
    );

    expect(run.exitCode).toBe(0);
    expect(run.presented?.diagnostics).toEqual([]);
    expect(statusHeadline(run)).toEqual('Up to date');
    expect(run.presented?.data).toMatchObject({
      spaces: expect.arrayContaining([
        expect.objectContaining({
          spaceId: EXTERNAL_SPACE,
          currentContract: HASH_EXTERNAL_HEAD,
          targetContract: HASH_EXTERNAL_HEAD,
        }),
      ]),
    });
  });

  it('names the extension head, not the app --to, when an extension space has no path', async () => {
    const project = await projectWithOneMigration();
    await addAllExternalSpace(project);
    const db = fakeDatabase({
      signatures: signaturesAt(HASH_HEAD),
      ledger: [{ migrationHash: project.migrationHash }],
    });

    const run = await harness(withAllExternalExtension(driverConfig(project, db))).run(
      ['migration', 'status', '--to', HASH_HEAD],
      { cwd: project.dir },
    );

    expect(run.exitCode).toBe(0);
    expect(statusHeadline(run)).toEqual(
      `No migration path from the database state to the head of extension space \`${EXTERNAL_SPACE}\` (${HASH_EXTERNAL_HEAD.slice(0, 12)}).`,
    );
  });

  it('records invariants the signature is missing as a warn diagnostic and still exits 0', async () => {
    const project = await createOfflineProject({ storageHash: HASH_HEAD });
    await seedMigrationPackage({
      appMigrationsDir: project.appMigrationsDir,
      dirName: '20260101T0000_base',
      from: null,
      to: HASH_BASE,
    });
    await seedMigrationPackage({
      appMigrationsDir: project.appMigrationsDir,
      dirName: '20260102T0000_unique_email',
      from: HASH_BASE,
      to: HASH_HEAD,
      ops: [invariantOp('users.email.unique')],
    });
    await writeRef(join(project.appMigrationsDir, 'refs'), 'production', {
      hash: HASH_HEAD,
      invariants: ['users.email.unique'],
    });
    const db = fakeDatabase({ signatures: signaturesAt(HASH_BASE) });

    const run = await harness(driverConfig(project, db)).run(
      ['migration', 'status', '--to', 'production', '--json'],
      { cwd: project.dir },
    );

    expect(run.exitCode).toBe(0);
    expect(codesAndSeverities(run.presented?.diagnostics ?? [])).toEqual([
      { code: 'MIGRATION.MISSING_INVARIANTS', severity: 'warn' },
    ]);
    expect(run.presented?.diagnostics.at(0)).toMatchObject({
      summary: `The database's contract signature does not record data changes: "users.email.unique"`,
      meta: { invariants: ['users.email.unique'], ref: { name: 'production' } },
    });
  });

  it('reports its findings only on the envelope, and the space as signature-not-in-graph', async () => {
    const project = await projectWithOneMigration();
    const db = fakeDatabase({ signatures: signaturesAt(HASH_UNKNOWN) });

    const run = await harness(driverConfig(project, db)).run(['migration', 'status', '--json'], {
      cwd: project.dir,
    });

    expect(resultMatchingOutputSchema('migration status', run.envelope)).toMatchObject({
      spaces: [{ origin: 'signature-not-in-graph', currentContract: HASH_UNKNOWN }],
    });
    expect(run.envelope?.diagnostics.map(({ code }) => code)).toEqual([
      'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
    ]);
  });

  it('heads the human output with the migrations directory and the masked database', async () => {
    const project = await projectWithOneMigration();
    const db = fakeDatabase({ signatures: signaturesAt(HASH_HEAD) });

    const run = await harness(driverConfig(project, db)).run(['migration', 'status'], {
      cwd: project.dir,
      isTty: { stdout: true },
    });

    expect(run.presented?.presentation.human.at(0)).toEqual({
      kind: 'fields',
      rail: true,
      rows: [
        { label: 'migrations', value: 'migrations' },
        { label: 'database', value: 'postgres://****:****@localhost:5432/appdb' },
        { label: 'change policy', value: 'migrate, reconcile' },
        {
          label: 'data protection',
          value: 'data-loss-with-consent, access-widening-with-consent',
        },
      ],
    });
  });

  it('draws the space tree as toned spans rather than a pre-coloured string', async () => {
    const project = await projectWithOneMigration();
    const db = fakeDatabase({ signatures: signaturesAt(HASH_HEAD) });

    const run = await harness(driverConfig(project, db)).run(['migration', 'status'], {
      cwd: project.dir,
      isTty: { stdout: true },
    });
    const drawing = run.presented?.presentation.human.at(1);

    expect(drawing).toMatchObject({ kind: 'drawing' });
    const lines = drawing !== undefined && drawing.kind === 'drawing' ? drawing.lines : [];
    expect(lines.length).toBeGreaterThan(0);
    expect(JSON.stringify(lines)).not.toContain('\\u001b');
    expect(JSON.stringify(lines)).toContain('"tone"');
  });

  it('renders the tree and the headline to stderr', async () => {
    const project = await projectWithOneMigration();
    const db = fakeDatabase({ signatures: signaturesAt(HASH_HEAD) });

    const run = await harness(driverConfig(project, db)).run(['migration', 'status'], {
      cwd: project.dir,
      isTty: { stdout: true, stderr: true },
    });
    const rendered = stripAnsi(run.stderr);

    expect(rendered).toContain('20260101T0000_initial');
    expect(rendered).toContain('Up to date');
    expect(run.stdout).toBe('');
  });

  it('prints the migration list fields plus status per migration, in document order; status is empty when it is null', async () => {
    const project = await projectWithTwoMigrations();
    const db = fakeDatabase({ signatures: signaturesAt(HASH_BASE) });

    const run = await harness(driverConfig(project, db)).run(['migration', 'status'], {
      cwd: project.dir,
    });

    expect(run.stdout).toBe(
      `app\t${DIR_HEAD}\t${HASH_BASE}\t${HASH_HEAD}\t1\tpending\n` +
        `app\t${DIR_BASE}\t\t${HASH_BASE}\t1\t\n`,
    );
  });

  it('reports a database with no signature as an info diagnostic that says how to adopt one that is not empty', async () => {
    const project = await projectWithOneMigration();

    const run = await harness(driverConfig(project)).run(
      ['migration', 'status', '--db', 'postgres://other/db'],
      { cwd: project.dir },
    );

    const adoptFirst =
      'The database has no contract signature, so `db migrate` applies the migrations on disk from the first one, which fits only an empty database. A database that is not empty needs adopting first: record the contract it is at with `{bin} db sign <contract> --db <url>`, naming the migration whose result it matches (`{bin} migration list` shows them), and `db migrate` then applies only the migrations after it.';
    expect(run.exitCode).toBe(0);
    expect(statusHeadline(run)).toEqual(
      `1 pending — the database has no contract signature; if it is empty, run \`prisma-test db migrate --to ${HASH_HEAD.slice(0, 12)} --db <url>\``,
    );
    expect(run.presented?.diagnostics).toEqual([
      {
        code: 'CONTRACT.SIGNATURE_MISSING',
        severity: 'info',
        summary: 'Database not signed',
        why: 'No contract signature is found in the database, and the application has migrations left to apply.',
        nextActions: [
          { kind: 'user-choice', label: adoptFirst.replaceAll('{bin}', 'prisma-test') },
        ],
      },
    ]);
  });

  it('says db sign cannot adopt a database with no signature whose change policy permits only migrations', async () => {
    const project = await projectWithOneMigration();
    const db = fakeDatabase({ config: { policies: { change: ['migrate'] } } });

    const run = await harness(driverConfig(project, db)).run(['migration', 'status', '--json'], {
      cwd: project.dir,
    });

    const notice =
      "The database has no contract signature, so `db migrate` applies the migrations on disk from the first one, which fits only an empty database. This database's change policy permits only migrations, so `db sign` cannot adopt it: if it is not empty, report it to whoever owns the database.";
    expect({ exitCode: run.exitCode, configReads: db.counters.configReads }).toEqual({
      exitCode: 0,
      configReads: 1,
    });
    expect(run.presented?.diagnostics).toEqual([
      expect.objectContaining({
        code: 'CONTRACT.SIGNATURE_MISSING',
        nextActions: [{ kind: 'user-choice', label: notice }],
      }),
    ]);
    expect(JSON.stringify(run.presented)).not.toMatch(/db sign </);
  });

  it('warns once when it cannot read the policies the notice needs, and claims nothing about them', async () => {
    const project = await projectWithOneMigration();
    const db = fakeDatabase({
      readConfigError: errorDatabasePoliciesReadFailed({
        why: 'The role that runs this command may not read the table prisma.config.',
        databaseConfigLocation: 'the table prisma.config',
      }),
    });

    const run = await harness(driverConfig(project, db)).run(['migration', 'status', '--json'], {
      cwd: project.dir,
    });

    const diagnostics = run.presented?.diagnostics ?? [];
    expect({
      exitCode: run.exitCode,
      configReads: db.counters.configReads,
      codes: diagnostics.map(({ code }) => code),
    }).toEqual({
      exitCode: 0,
      configReads: 1,
      codes: ['CONTRACT.DATABASE_POLICIES_READ_FAILED', 'CONTRACT.SIGNATURE_MISSING'],
    });
    const notice = JSON.stringify(diagnostics[1]);
    expect(notice).not.toContain('change policy');
    expect(notice).toContain('needs adopting first');
  });

  it('says nothing of adopting a database when only an extension space has migrations left', async () => {
    const project = await projectWithOneMigration();
    await addAllExternalSpace(project);

    const run = await harness(withAllExternalExtension(driverConfig(project, fakeDatabase()))).run(
      ['migration', 'status', '--to', '@db', '--json'],
      { cwd: project.dir },
    );

    expect(run.exitCode).toBe(0);
    expect(
      (run.presented?.diagnostics ?? []).filter(
        ({ code }) => code === 'CONTRACT.SIGNATURE_MISSING',
      ),
    ).toEqual([]);
  });

  it('says nothing of adopting a database whose signature a migration records', async () => {
    const project = await projectWithTwoMigrations();
    const db = fakeDatabase({ signatures: signaturesAt(HASH_BASE) });

    const run = await harness(driverConfig(project, db)).run(['migration', 'status'], {
      cwd: project.dir,
    });

    expect(statusHeadline(run)).toEqual(
      `1 pending — run \`prisma-test db migrate --to ${HASH_HEAD.slice(0, 12)}\``,
    );
  });

  it('closes the ends of the run summary line with the pending count', async () => {
    const project = await projectWithOneMigration();

    const run = await harness(driverConfig(project)).run(['migration', 'status'], {
      cwd: project.dir,
      isTty: { stdout: true },
    });

    expect(run.presented?.presentation.human.at(-1)).toEqual({
      kind: 'summary',
      status: 'warn',
      text: `1 pending — the database has no contract signature; if it is empty, run \`prisma-test db migrate --to ${HASH_HEAD.slice(0, 12)}\``,
    });
  });

  it('marks the data-only migration that provides a missing data change pending, not up to date, when the database is at the ref', async () => {
    const project = await projectWithOneMigration();
    await seedMigrationPackage({
      appMigrationsDir: project.appMigrationsDir,
      dirName: '20260102T0000_backfill',
      from: HASH_HEAD,
      to: HASH_HEAD,
      ops: [dataOp('backfill')],
    });
    await writeRef(join(project.appMigrationsDir, 'refs'), 'prod', {
      hash: HASH_HEAD,
      invariants: ['backfill'],
    });
    const db = fakeDatabase({ signatures: signaturesAt(HASH_HEAD) });

    const run = await harness(driverConfig(project, db)).run(
      ['migration', 'status', '--to', 'prod'],
      { cwd: project.dir, isTty: { stdout: true } },
    );

    expect({
      exitCode: run.exitCode,
      headline: run.presented?.presentation.human.at(-1),
      codes: codesAndSeverities(run.presented?.diagnostics ?? []),
    }).toEqual({
      exitCode: 0,
      headline: {
        kind: 'summary',
        status: 'warn',
        text: '1 pending, providing data changes "backfill" — run `prisma-test db migrate --to prod`',
      },
      codes: [{ code: 'MIGRATION.MISSING_INVARIANTS', severity: 'warn' }],
    });
  });

  it('reports the space as pending in --json, with the data-only migration marked pending, when the database is at the ref but lacks a data change it requires', async () => {
    const project = await projectWithOneMigration();
    await seedMigrationPackage({
      appMigrationsDir: project.appMigrationsDir,
      dirName: '20260102T0000_backfill',
      from: HASH_HEAD,
      to: HASH_HEAD,
      ops: [dataOp('backfill')],
    });
    await writeRef(join(project.appMigrationsDir, 'refs'), 'prod', {
      hash: HASH_HEAD,
      invariants: ['backfill'],
    });
    const db = fakeDatabase({
      signatures: signaturesAt(HASH_HEAD),
      ledger: [{ migrationHash: project.migrationHash }],
    });

    const run = await harness(driverConfig(project, db)).run(
      ['migration', 'status', '--to', 'prod', '--json'],
      { cwd: project.dir },
    );

    const result = resultMatchingOutputSchema('migration status', run.envelope) as {
      spaces: readonly {
        spaceId: string;
        state: string;
        migrations: readonly { dirName: string; status?: string }[];
      }[];
    };
    expect(
      result.spaces.map(({ spaceId, state, migrations }) => ({
        spaceId,
        state,
        migrations: migrations.map(({ dirName, status }) => ({ dirName, status })),
      })),
    ).toEqual([
      {
        spaceId: 'app',
        state: 'pending',
        migrations: [
          { dirName: '20260102T0000_backfill', status: 'pending' },
          { dirName: '20260101T0000_initial', status: 'applied' },
        ],
      },
    ]);
  });

  it('marks a data-only migration the ledger records as running again, and says why', async () => {
    const project = await projectWithOneMigration();
    const backfill = await seedMigrationPackage({
      appMigrationsDir: project.appMigrationsDir,
      dirName: '20260102T0000_backfill',
      from: HASH_HEAD,
      to: HASH_HEAD,
      ops: [dataOp('backfill')],
    });
    await writeRef(join(project.appMigrationsDir, 'refs'), 'prod', {
      hash: HASH_HEAD,
      invariants: ['backfill'],
    });
    const db = fakeDatabase({
      signatures: signaturesAt(HASH_HEAD),
      ledger: [{ migrationHash: project.migrationHash }, { migrationHash: backfill.migrationHash }],
    });

    const run = await harness(driverConfig(project, db)).run(
      ['migration', 'status', '--to', 'prod'],
      { cwd: project.dir },
    );
    const backfillRow = stripAnsi(run.stderr + run.stdout)
      .split('\n')
      .find((line) => line.includes('20260102T0000_backfill'));

    expect({
      row: backfillRow?.trim(),
      why: run.presented?.diagnostics.find(({ code }) => code === 'MIGRATION.MISSING_INVARIANTS')
        ?.why,
    }).toEqual({
      row: expect.stringMatching(/ pending, runs again$/),
      why: "Ref `prod` requires data changes that the database's contract signature does not record. `prisma-test db migrate --to prod` runs the migrations that provide them, and the signature then records them. If a migration that provides one is marked `pending, runs again`, the ledger already records it as applied. It runs again because the signature does not record its data change.",
    });
  });

  it("leaves the application space's missing data changes out when --space names an extension", async () => {
    const project = await projectWithOneMigration();
    await writeRef(join(project.appMigrationsDir, 'refs'), 'prod', {
      hash: HASH_HEAD,
      invariants: ['backfill'],
    });
    await seedMigrationPackage({
      appMigrationsDir: project.appMigrationsDir,
      dirName: '20260102T0000_side',
      from: null,
      to: HASH_BASE,
      ops: [dataOp('backfill')],
    });
    await addAllExternalSpace(project);
    const db = fakeDatabase({ signatures: signaturesWithExternalAtHead(HASH_HEAD) });

    const run = await harness(withAllExternalExtension(driverConfig(project, db))).run(
      ['migration', 'status', '--to', 'prod', '--space', EXTERNAL_SPACE],
      { cwd: project.dir, isTty: { stdout: true } },
    );

    expect({
      exitCode: run.exitCode,
      headline: run.presented?.presentation.human.at(-1),
      codes: codesAndSeverities(run.presented?.diagnostics ?? []),
    }).toEqual({
      exitCode: 0,
      headline: { kind: 'summary', status: 'ok', text: 'No migrations found' },
      codes: [],
    });
  });

  it('repeats a given --db in the db migrate the run summary line names', async () => {
    const project = await projectWithOneMigration();

    const run = await harness(driverConfig(project)).run(
      ['migration', 'status', '--db', 'postgres://other/db'],
      { cwd: project.dir, isTty: { stdout: true } },
    );

    expect(run.presented?.presentation.human.at(-1)).toEqual({
      kind: 'summary',
      status: 'warn',
      text: `1 pending — the database has no contract signature; if it is empty, run \`prisma-test db migrate --to ${HASH_HEAD.slice(0, 12)} --db <url>\``,
    });
  });

  it.each([{ argv: [] }, { argv: ['--to', '@db'] }])(
    'errors when no connection is configured, and names migration graph for the graph alone: $argv',
    async ({ argv }) => {
      const project = await projectWithOneMigration();
      const config = driverConfig(project);

      const run = await harness({ ...config, db: undefined }).run(
        ['migration', 'status', ...argv, '--json'],
        { cwd: project.dir },
      );

      expect(run.exitCode).toBe(2);
      expect(run.envelope).toMatchObject({
        ok: false,
        error: {
          code: 'CONFIG.DB_CONNECTION_REQUIRED',
          why: expect.stringContaining('`prisma-test migration graph`'),
          meta: { missingFlags: ['--db'] },
        },
      });
      expect(JSON.stringify(run.envelope)).not.toContain('--from');
    },
  );

  it('keeps --to in the retry command it suggests when no connection is configured', async () => {
    const project = await projectWithOneMigration();
    const config = driverConfig(project);

    const run = await harness({ ...config, db: undefined }).run(
      ['migration', 'status', '--to', HASH_HEAD, '--json'],
      { cwd: project.dir },
    );

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: {
        code: 'CONFIG.DB_CONNECTION_REQUIRED',
        meta: { missingFlags: ['--db'] },
        nextActions: [
          expect.objectContaining({
            label: expect.stringContaining(`migration status --to ${HASH_HEAD} --db $DATABASE_URL`),
          }),
        ],
      },
    });
  });

  it('asks for a driver when only the driver is absent', async () => {
    const project = await projectWithOneMigration();
    const config = driverConfig(project);

    const run = await harness({ ...config, driver: undefined }).run(
      ['migration', 'status', '--json'],
      { cwd: project.dir },
    );

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: { code: 'CONFIG.DRIVER_REQUIRED' },
    });
  });

  it('errors when --space names a space that is not on disk', async () => {
    const project = await projectWithOneMigration();

    const run = await harness(driverConfig(project)).run(
      ['migration', 'status', '--space', 'nope', '--json'],
      { cwd: project.dir },
    );

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({ ok: false, error: { code: 'MIGRATION.SPACE_NOT_FOUND' } });
  });

  it('prints the glyph key as its own drawing under --legend', async () => {
    const project = await projectWithOneMigration();

    const run = await harness(driverConfig(project)).run(['migration', 'status', '--legend'], {
      cwd: project.dir,
      isTty: { stdout: true },
    });
    const blocks = run.presented?.presentation.human ?? [];
    const legend = JSON.stringify(blocks.at(1));

    expect(blocks.at(1)).toMatchObject({ kind: 'drawing' });
    expect(legend).toContain('applied');
    expect(legend).toContain('reserved labels — also typeable as --from/--to tokens');
    expect(legend).toContain('user-defined refs');
  });

  it('renders the tree with ASCII glyphs under --ascii', async () => {
    const project = await projectWithOneMigration();

    const run = await harness(driverConfig(project)).run(['migration', 'status', '--ascii'], {
      cwd: project.dir,
      isTty: { stdout: true, stderr: true },
    });
    const migrationLine = stripAnsi(run.stderr)
      .split('\n')
      .find((line) => line.includes('20260101T0000_initial'));

    expect(run.exitCode).toBe(0);
    expect(migrationLine).toBeDefined();
    expect(migrationLine).toContain('|^');
    expect(migrationLine).toContain(`- -> ${HASH_HEAD.slice(0, 7)}`);
    expect(migrationLine).not.toContain('│↑');
    expect(migrationLine).not.toContain('→');
  });

  it('closes the connection and keeps the structured error when the signature read fails', async () => {
    const project = await projectWithOneMigration();
    const db = fakeDatabase({
      readSignaturesError: new Error('connection reset'),
      closeError: new Error('close failed'),
    });

    const run = await harness(driverConfig(project, db)).run(['migration', 'status', '--json'], {
      cwd: project.dir,
    });

    expect(db.counters.closes).toBe(1);
    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({ ok: false, error: { code: 'CLI.UNEXPECTED' } });
  });

  it('prints the whole advice of a corrupt signature row in plain text, not only a command that fails the same way', async () => {
    const project = await projectWithOneMigration();
    const db = fakeDatabase({
      readSignaturesError: errorSignatureRowCorrupt({
        why: 'Invalid contract signature row: core_hash must be a string (was null)',
        space: 'app',
        signatureLocation: 'prisma.signatures',
      }),
    });

    const run = await harness(driverConfig(project, db)).run(['migration', 'status'], {
      cwd: project.dir,
    });

    const output = stripAnsi(run.stdout + run.stderr);
    expect(output).toContain(
      '→ The prisma.signatures row for space "app" contains invalid data. Where the database\'s change policy permits reconcile, delete the row, then run `prisma-test db sign --db <url>` to write a fresh signature; where it does not, report the row to whoever owns the database.',
    );
    expect(output).not.toContain('Write a fresh signature:');
  });
});
