import { errorDatabasePoliciesReadFailed } from '@internal/errors/execution';
import { writeRef } from '@internal/migration-tools/refs';
import { join } from 'pathe';
import stripAnsi from 'strip-ansi';
import { afterEach, describe, expect, it } from 'vitest';
import { databaseConfig } from '../helpers/database-config';
import { resultMatchingOutputSchema } from '../helpers/output-schema';
import { statusHeadline } from '../helpers/status-headline';
import { removeOfflineProjects } from './fixtures/offline-project';
import {
  CONNECTION,
  DIR_BASE,
  DIR_HEAD,
  driverConfig,
  fakeDatabase,
  HASH_HEAD,
  HASH_UNKNOWN,
  harness,
  projectWithOneMigration,
  projectWithTwoMigrations,
  signaturesAt,
} from './fixtures/status-database';

afterEach(removeOfflineProjects);

async function statusAgainst(args: {
  readonly policies: unknown;
  readonly json: boolean;
  readonly readConfigError?: Error;
  readonly to?: boolean;
}) {
  const project = await projectWithOneMigration();
  await writeRef(join(project.appMigrationsDir, 'refs'), 'production', {
    hash: HASH_HEAD,
    invariants: [],
    policies: { change: ['migrate'], dataProtection: { dataLoss: 'data-loss-forbidden' } },
  });
  const db = fakeDatabase({
    signatures: signaturesAt(HASH_HEAD),
    config: databaseConfig(args.policies),
    ledger: [{ migrationHash: project.migrationHash }],
    ...(args.readConfigError === undefined ? {} : { readConfigError: args.readConfigError }),
  });
  const run = await harness(driverConfig(project, db)).run(
    [
      'migration',
      'status',
      ...(args.to === false ? [] : ['--to', 'production']),
      ...(args.json ? ['--json'] : []),
    ],
    { cwd: project.dir, isTty: { stdout: true } },
  );
  return Object.assign(run, { configReads: db.counters.configReads });
}

describe('migration status --to <ref>, the ref declares policies', () => {
  it('lists each declared setting that differs from the database, and says so in the summary', async () => {
    const run = await statusAgainst({ policies: undefined, json: false });

    expect(run.exitCode).toBe(0);
    const output = stripAnsi(run.stdout + run.stderr);
    expect(output).toContain('differences');
    expect(output).toContain('change: ref declares migrate, database has migrate, reconcile');
    expect(output).toContain(
      'dataProtection.dataLoss: ref declares data-loss-forbidden, database has data-loss-with-consent',
    );
    expect(output).toContain('Up to date; policies differ from production');
  });

  it('carries the differences in the json document', async () => {
    const run = await statusAgainst({ policies: { change: ['migrate'] }, json: true });

    expect(run.exitCode).toBe(0);
    expect(resultMatchingOutputSchema('migration status', run.envelope)).toMatchObject({
      policyDifferences: [
        {
          setting: 'dataProtection.dataLoss',
          declared: 'data-loss-forbidden',
          inForce: 'data-loss-with-consent',
        },
      ],
    });
  });

  it('reports policies it cannot read as a finding, without differences, and still gives its report', async () => {
    const run = await statusAgainst({ policies: { change: 'nope' }, json: true });

    expect(run.exitCode).toBe(0);
    expect(run.presented?.diagnostics).toMatchObject([
      { code: 'CONTRACT.DATABASE_POLICIES_CORRUPT', severity: 'warn' },
    ]);
    expect(run.presented?.data).toMatchObject({ spaces: [{ state: 'up-to-date' }] });
    expect(run.presented?.data).not.toHaveProperty('policyDifferences');
  });

  it('reports policies the role may not read as a finding naming where they are recorded, and still gives its report', async () => {
    const run = await statusAgainst({
      policies: undefined,
      json: true,
      readConfigError: errorDatabasePoliciesReadFailed({
        why: 'The role that runs this command may not read the table prisma.config.',
        databaseConfigLocation: 'the table prisma.config',
      }),
    });

    expect({ exitCode: run.exitCode, configReads: run.configReads }).toEqual({
      exitCode: 0,
      configReads: 1,
    });
    expect(run.presented?.diagnostics).toMatchObject([
      {
        code: 'CONTRACT.DATABASE_POLICIES_READ_FAILED',
        severity: 'warn',
        meta: { databaseConfigLocation: 'the table prisma.config' },
      },
    ]);
    expect(run.presented?.data).toMatchObject({ spaces: [{ state: 'up-to-date' }] });
    expect(run.presented?.data).not.toHaveProperty('policyDifferences');
  });

  describe('a config read whose driver error quotes the connection string', () => {
    const readFailed = () =>
      errorDatabasePoliciesReadFailed({
        why: `permission denied for table config on ${CONNECTION}`,
        databaseConfigLocation: 'the table prisma.config',
      });
    const driverFailure = () => new Error(`connection to ${CONNECTION} was reset`);

    it.each([
      { error: 'the policies read failure', readConfigError: readFailed, json: false },
      { error: 'the policies read failure', readConfigError: readFailed, json: true },
      { error: 'any other driver error', readConfigError: driverFailure, json: false },
      { error: 'any other driver error', readConfigError: driverFailure, json: true },
    ])('leaves it out of $error (json: $json)', async ({ readConfigError, json }) => {
      const run = await statusAgainst({
        policies: undefined,
        json,
        readConfigError: readConfigError(),
      });

      const output = run.stdout + run.stderr + JSON.stringify(run.presented ?? null);
      expect({
        configReads: run.configReads,
        quotesConnection: output.includes(CONNECTION),
      }).toEqual({
        configReads: 1,
        quotesConnection: false,
      });
    });
  });

  it('does not read the database config when nothing needs the policies, so a role that may not read it runs plain status', async () => {
    const run = await statusAgainst({
      policies: undefined,
      json: true,
      to: false,
      readConfigError: errorDatabasePoliciesReadFailed({
        why: 'The role that runs this command may not read the table prisma.config.',
        databaseConfigLocation: 'the table prisma.config',
      }),
    });

    expect({
      exitCode: run.exitCode,
      configReads: run.configReads,
      diagnostics: run.presented?.diagnostics,
    }).toEqual({ exitCode: 0, configReads: 0, diagnostics: [] });
  });

  it('reports no differences when the database records what the ref declares', async () => {
    const run = await statusAgainst({
      policies: { change: ['migrate'], dataProtection: { dataLoss: 'data-loss-forbidden' } },
      json: true,
    });

    expect(run.presented?.data).toMatchObject({ spaces: [{ state: 'up-to-date' }] });
    expect(run.presented?.data).toMatchObject({ policyDifferences: [] });
  });
});

describe('migration status on a signature outside the migration graph', () => {
  async function offGraphStatus(policies: unknown) {
    const project = await projectWithOneMigration();
    const db = fakeDatabase({
      signatures: signaturesAt(HASH_UNKNOWN),
      config: databaseConfig(policies),
    });
    return harness(driverConfig(project, db)).run(['migration', 'status'], {
      cwd: project.dir,
    });
  }

  it('advises only authoring migrations when the change policy permits only migrations', async () => {
    const run = await offGraphStatus({ change: ['migrate'] });
    const advice =
      "This database's change policy permits only migrations: author migrations that bring it back onto the migration graph, commit them, and deploy again";

    expect(run.presented?.diagnostics).toMatchObject([
      {
        code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
        meta: { spaceId: 'app', change: ['migrate'] },
        nextActions: [{ kind: 'user-choice', label: advice }],
      },
    ]);
  });

  it('advises db sign and db update when the change policy permits reconciling', async () => {
    const run = await offGraphStatus(undefined);

    expect(run.presented?.diagnostics).toMatchObject([
      {
        code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
        nextActions: [{ command: 'prisma-test db sign' }, { command: 'prisma-test db update' }],
      },
    ]);
  });

  it('gives the signing advice db migrate gives when the ledger shows an earlier release gave the contracts other hashes', async () => {
    const project = await projectWithTwoMigrations();
    const oldBase = `0ld${'3'.repeat(61)}`;
    const row = (migrationName: string, from: string | null, to: string) => ({
      space: 'app',
      migrationName,
      migrationHash: `sha256:${migrationName}`,
      from,
      to,
      appliedAt: new Date(0),
      operationCount: 1,
    });
    const ledger = [row(DIR_BASE, null, oldBase), row(DIR_HEAD, oldBase, HASH_UNKNOWN)];
    const db = fakeDatabase({ signatures: signaturesAt(HASH_UNKNOWN), ledger });

    const run = await harness(driverConfig(project, db)).run(['migration', 'status'], {
      cwd: project.dir,
    });

    const finding = run.presented?.diagnostics?.find(
      (diagnostic) => diagnostic.code === 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
    );
    expect(finding?.why).toBe(
      "The database's contract signature names no contract in the on-disk migration graph. Every migration its ledger records is still on disk under the same name, but its contract signature and ledger record the hashes an earlier release gave those contracts.",
    );
    expect(finding?.nextActions.map((action) => action.kind)).toEqual([
      'user-choice',
      'user-choice',
    ]);
    expect(finding?.nextActions[0]).toMatchObject({
      label: expect.stringContaining('8.0.0-rc.28-to-8.0.0-rc.29'),
    });
  });

  it('reports policies it cannot read as a finding and recommends no command, still giving its report', async () => {
    const run = await offGraphStatus({ change: 'nope' });

    expect(run.exitCode).toBe(0);
    expect(run.presented?.diagnostics).toMatchObject([
      {
        code: 'CONTRACT.DATABASE_POLICIES_CORRUPT',
        severity: 'warn',
        nextActions: [
          {
            kind: 'user-choice',
            label:
              'Ask whoever owns this database to correct the policies recorded in the table prisma.config.',
          },
        ],
      },
      { code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH', severity: 'warn', nextActions: [] },
    ]);
    expect(statusHeadline(run)).toEqual(
      `The database's contract signature ${HASH_UNKNOWN.slice(0, 12)} is not in the on-disk migration graph`,
    );
  });
});
