import { errorDatabasePoliciesReadFailed } from '@internal/errors/execution';
import { writeRef } from '@internal/migration-tools/refs';
import { InvariantError } from '@internal/utils/invariant-error';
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
        why: "The role that runs this command may not read the table prisma.config. Could not read the database's policies from the table prisma.config.",
        nextActions: [
          {
            kind: 'user-choice',
            label: 'Verify read permissions, connectivity, and locks, then retry.',
          },
        ],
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

  it('gives no warning when nothing else needs the policies and the role may not read them, so such a role runs plain status', async () => {
    const run = await statusAgainst({
      policies: undefined,
      json: true,
      to: false,
      readConfigError: errorDatabasePoliciesReadFailed({
        why: 'The role that runs this command may not read the table prisma.config.',
        databaseConfigLocation: 'the table prisma.config',
      }),
    });

    expect({ exitCode: run.exitCode, diagnostics: run.presented?.diagnostics }).toEqual({
      exitCode: 0,
      diagnostics: [],
    });
    const result = resultMatchingOutputSchema('migration status', run.envelope);
    expect(result).not.toHaveProperty('policies');
    expect(result).toMatchObject({
      policiesUnreadable: {
        code: 'CONTRACT.DATABASE_POLICIES_READ_FAILED',
        databaseConfigLocation: 'the table prisma.config',
      },
    });
  });

  it('says in its text that the policies could not be read when nothing else needs them', async () => {
    const run = await statusAgainst({
      policies: undefined,
      json: false,
      to: false,
      readConfigError: errorDatabasePoliciesReadFailed({
        why: 'The role that runs this command may not read the table prisma.config.',
        databaseConfigLocation: 'the table prisma.config',
      }),
    });

    expect(stripAnsi(run.stdout + run.stderr)).toMatch(
      /policies:\s+could not be read from the table prisma\.config/,
    );
  });

  it.each([{ json: true }, { json: false }])(
    'never fails plain status when the read of the policies fails for another reason (json: $json)',
    async ({ json }) => {
      const run = await statusAgainst({
        policies: undefined,
        json,
        to: false,
        readConfigError: new Error('Connection terminated unexpectedly'),
      });

      expect({ exitCode: run.exitCode, diagnostics: run.presented?.diagnostics }).toEqual({
        exitCode: 0,
        diagnostics: [],
      });
      if (json) {
        expect(resultMatchingOutputSchema('migration status', run.envelope)).toMatchObject({
          policiesUnreadable: {
            code: 'CLI.UNEXPECTED',
            databaseConfigLocation: 'the table prisma.config',
          },
        });
      } else {
        expect(stripAnsi(run.stdout + run.stderr)).toMatch(
          /policies:\s+could not be read from the table prisma\.config/,
        );
      }
    },
  );

  it('fails plain status on a fault in its own code while reading the policies', async () => {
    const run = await statusAgainst({
      policies: undefined,
      json: true,
      to: false,
      readConfigError: new InvariantError('the config reader broke'),
    });

    expect(run.exitCode).not.toBe(0);
  });

  it('warns on invalid policies in plain status, as a fault in the database, not as policies it could not read', async () => {
    const run = await statusAgainst({ policies: { change: 'nope' }, json: true, to: false });

    expect({ exitCode: run.exitCode, diagnostics: run.presented?.diagnostics }).toMatchObject({
      exitCode: 0,
      diagnostics: [{ code: 'CONTRACT.DATABASE_POLICIES_CORRUPT', severity: 'warn' }],
    });
    const result = resultMatchingOutputSchema('migration status', run.envelope);
    expect(result).not.toHaveProperty('policies');
    expect(result).not.toHaveProperty('policiesUnreadable');
  });

  it('says nothing of reading the policies in its text when they are invalid, only warns', async () => {
    const run = await statusAgainst({ policies: { change: 'nope' }, json: false, to: false });

    expect(stripAnsi(run.stdout + run.stderr)).not.toContain('could not be read');
    expect(run.presented?.diagnostics.map(({ code }) => code)).toEqual([
      'CONTRACT.DATABASE_POLICIES_CORRUPT',
    ]);
  });

  it("shows the database's policies, defaults filled in, in --json", async () => {
    const run = await statusAgainst({
      policies: { change: ['migrate'], dataProtection: { dataLoss: 'data-loss-forbidden' } },
      json: true,
      to: false,
    });

    expect(resultMatchingOutputSchema('migration status', run.envelope)).toMatchObject({
      policies: {
        change: ['migrate'],
        dataProtection: {
          dataLoss: 'data-loss-forbidden',
          accessWidening: 'access-widening-with-consent',
        },
      },
    });
  });

  it("shows the database's policies in its text", async () => {
    const run = await statusAgainst({ policies: undefined, json: false, to: false });

    const output = stripAnsi(run.stdout + run.stderr);
    expect(output).toMatch(/change policy:\s+migrate, reconcile/);
    expect(output).toMatch(
      /data protection:\s+data-loss-with-consent, access-widening-with-consent/,
    );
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

  const offGraphSummary = 'The database is at a contract that is not in the migration graph';
  const offGraphWhy = `The database's contract signature names ${HASH_UNKNOWN}, which no migration in migrations/app starts or ends at. A migration it applied was planned again or deleted, or \`db update\` moved it to a contract no migration ends at.`;

  it('advises only authoring migrations when the change policy permits only migrations, in the words db migrate uses', async () => {
    const run = await offGraphStatus({ change: ['migrate'] });
    const advice = `This database's change policy permits only migrations. Author migrations that bring it back onto the graph: one from the nearest contract in the migration graph to its current contract, then one from there to ${HASH_HEAD}. Commit them and deploy again.`;

    expect(run.presented?.diagnostics).toEqual([
      {
        code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
        severity: 'warn',
        summary: offGraphSummary,
        why: offGraphWhy,
        meta: {
          spaceId: 'app',
          signature: { storageHash: HASH_UNKNOWN },
          targetHash: HASH_HEAD,
          change: ['migrate'],
          missingMigrations: [],
        },
        nextActions: [{ kind: 'user-choice', label: advice }],
      },
    ]);
  });

  it('advises previewing and running db update when the change policy permits reconciling, as db migrate does', async () => {
    const run = await offGraphStatus(undefined);

    expect(run.presented?.diagnostics).toMatchObject([
      {
        code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
        summary: offGraphSummary,
        why: offGraphWhy,
        nextActions: [
          { command: `prisma-test db update --to ${HASH_HEAD} --dry-run` },
          { command: `prisma-test db update --to ${HASH_HEAD}` },
        ],
      },
    ]);
  });

  it('shows every action of the advice for a signature off the graph, with the name of the binary', async () => {
    const run = await offGraphStatus(undefined);
    const printed = stripAnsi(run.stderr);

    expect(printed).toContain(
      `→ db update moves the database without a reset, and asks before losing data unless the database permits it. Preview the changes: prisma-test db update --to ${HASH_HEAD} --dry-run\n→ Then reconcile the database: prisma-test db update --to ${HASH_HEAD}\n`,
    );
    expect(printed).not.toContain('{bin}');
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
      `The database's contract signature names ${HASH_UNKNOWN}, which no migration in migrations/app starts or ends at. Every migration its ledger records is still on disk under the same name, but its contract signature and ledger record the hashes an earlier release gave those contracts. The upgrade instructions of the release that changed these hashes say whether the database needs signing, at which contract, and with which command.`,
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
              'Ask whoever owns this database to correct the policies recorded in the table prisma.config. Do not delete them: the database would then read as having the default policies.',
          },
        ],
      },
      {
        code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
        severity: 'warn',
        summary: offGraphSummary,
        why: offGraphWhy,
        nextActions: [
          {
            kind: 'user-choice',
            label:
              "The database's change policy cannot be read, so the way back onto the graph cannot be chosen: have whoever owns the database make its policies readable first.",
          },
        ],
      },
    ]);
    expect(statusHeadline(run)).toEqual(
      `The database's contract signature ${HASH_UNKNOWN.slice(0, 12)} is not in the on-disk migration graph`,
    );
  });
});
