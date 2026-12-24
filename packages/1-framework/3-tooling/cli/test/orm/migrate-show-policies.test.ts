import { writeFile } from 'node:fs/promises';
import { writeRef } from '@internal/migration-tools/refs';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildProject,
  buildProjectWithoutMigrations,
  C1,
  C2,
  contractEnvelope,
  harness,
  mocks,
  ormConfig,
  removeMigrateShowProjects,
  resetMigrateShowMocks,
  writePkg,
} from './fixtures/migrate-show-project';

afterEach(removeMigrateShowProjects);
beforeEach(resetMigrateShowMocks);

async function projectWithProductionRef(): Promise<string> {
  const cwd = await buildProject();
  await writeRef(join(cwd, 'migrations', 'app', 'refs'), 'production', {
    hash: C2,
    invariants: [],
    policies: { change: ['migrate'] },
  });
  mocks.readAllSignatures.mockResolvedValue(new Map());
  return cwd;
}

describe('db migrate --dry-run, a ref that declares policies', () => {
  it('previews the refusal db migrate would raise', async () => {
    const cwd = await projectWithProductionRef();

    const run = await harness(ormConfig(cwd)).run(
      ['db', 'migrate', '--dry-run', '--to', 'production', '--json'],
      { cwd },
    );

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: {
        code: 'MIGRATION.POLICY_MISMATCH',
        why: 'production declares change: migrate; the database has change: migrate, reconcile.',
      },
    });
  });

  it("compares the ref with the policies the database's config records, not with the signatures", async () => {
    const cwd = await projectWithProductionRef();
    mocks.readDatabaseConfig.mockResolvedValue({ policies: { change: ['migrate'] } });

    const run = await harness(ormConfig(cwd)).run(
      ['db', 'migrate', '--dry-run', '--to', 'production', '--json'],
      { cwd },
    );

    expect({ exitCode: run.exitCode, read: mocks.readDatabaseConfig.mock.calls.length }).toEqual({
      exitCode: 0,
      read: 1,
    });
  });

  it('offers no db sign to adopt a database with no signature whose change policy permits only migrations', async () => {
    const cwd = await buildProjectWithoutMigrations();
    mocks.readDatabaseConfig.mockResolvedValue({ policies: { change: ['migrate'] } });

    const run = await harness(ormConfig(cwd)).run(['db', 'migrate', '--dry-run'], { cwd });

    const output = run.stdout + run.stderr;
    expect(output).toContain(
      "This database's change policy permits only migrations, so `db sign` cannot adopt it: if it is not empty, report it to whoever owns the database",
    );
    expect(output).not.toContain('db sign --db');
  });

  it('previews the route when --permit-policy-change consents', async () => {
    const cwd = await projectWithProductionRef();

    const run = await harness(ormConfig(cwd)).run(
      ['db', 'migrate', '--dry-run', '--to', 'production', '--permit-policy-change', '--json'],
      { cwd },
    );

    expect(run.exitCode).toBe(0);
  });
});

describe('db migrate --dry-run on a database outside the graph', () => {
  it('offers no db update when both ways are recorded, which may be the default, and a migration changed it last', async () => {
    const cwd = await buildProject();
    const elsewhere = 'e'.repeat(64);
    mocks.readAllSignatures.mockResolvedValue(
      new Map([['app', { storageHash: elsewhere, invariants: [], meta: {} }]]),
    );
    mocks.readLedger.mockResolvedValue([
      {
        space: 'app',
        migrationName: '20261013T0910_waiting_list',
        migrationHash: 'sha256:waiting_list',
        from: null,
        to: elsewhere,
        appliedAt: new Date(0),
        operationCount: 1,
      },
    ]);
    mocks.readDatabaseConfig.mockResolvedValue({
      policies: {
        change: ['migrate', 'reconcile'],
        dataProtection: {
          dataLoss: 'data-loss-forbidden',
          accessWidening: 'access-widening-with-consent',
        },
      },
    });

    const run = await harness(ormConfig(cwd)).run(['db', 'migrate', '--dry-run', '--json'], {
      cwd,
    });

    expect(run.envelope).toMatchObject({
      error: { code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH' },
    });
    expect(JSON.stringify(run.envelope)).not.toContain('db update');
  });
});

describe('db migrate --dry-run with no path to the target', () => {
  it('advises applying with the flags of the run', async () => {
    const cwd = await buildProject();
    await writeRef(join(cwd, 'migrations', 'app', 'refs'), 'production', {
      hash: C1,
      invariants: [],
    });
    mocks.readAllSignatures.mockResolvedValue(
      new Map([['app', { storageHash: C2, invariants: [], meta: {} }]]),
    );

    const run = await harness(ormConfig(cwd)).run(
      ['db', 'migrate', '--dry-run', '--to', 'production', '--permit-policy-change', '--json'],
      { cwd },
    );

    expect(run.envelope).toMatchObject({
      ok: false,
      error: {
        code: 'MIGRATION.PATH_UNREACHABLE',
        nextActions: expect.arrayContaining([
          expect.objectContaining({
            label: 'Plan the missing edge',
            command: expect.stringContaining(`migration plan --from ${C2} --to production`),
          }),
          expect.objectContaining({
            label: 'Apply it',
            command: expect.stringContaining('db migrate --to production --permit-policy-change'),
          }),
        ]),
      },
    });
  });
});

describe('db migrate --dry-run --permit-policy-change without a ref', () => {
  it('refuses the flag before it connects', async () => {
    const cwd = await projectWithProductionRef();

    const run = await harness(ormConfig(cwd)).run(
      ['db', 'migrate', '--dry-run', '--to', C2, '--permit-policy-change', '--json'],
      { cwd },
    );

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: {
        code: 'CLI.INVALID_ARGUMENTS',
        summary: '--permit-policy-change needs --to <ref>',
        why: `${C2} is not a ref, so it declares no policies to write.`,
        meta: { command: 'db migrate', to: C2 },
      },
    });
    expect(mocks.connect).not.toHaveBeenCalled();
  });
});

describe('db migrate --dry-run, a database whose data protection policy forbids data loss', () => {
  it('previews the refusal db migrate would raise for a pending migration that drops a column', async () => {
    const cwd = await buildProject();
    const c3 = '3'.repeat(64);
    const dirName = await writePkg(
      join(cwd, 'migrations', 'app'),
      { from: C2, to: c3, providedInvariants: [], createdAt: '2026-01-01T10:02:00.000Z' },
      [
        {
          id: 'column.users.nickname.drop',
          label: 'Drop column nickname',
          operationClass: 'destructive',
        },
      ],
    );
    await writeFile(join(cwd, 'contract.json'), JSON.stringify(contractEnvelope(c3)));
    mocks.readAllSignatures.mockResolvedValue(
      new Map([['app', { storageHash: C2, invariants: [] }]]),
    );
    mocks.readDatabaseConfig.mockResolvedValue({
      policies: { dataProtection: { dataLoss: 'data-loss-forbidden' } },
    });

    const run = await harness(ormConfig(cwd)).run(['db', 'migrate', '--dry-run', '--json'], {
      cwd,
    });

    expect(run.exitCode).toBe(2);
    expect(run.envelope).toMatchObject({
      ok: false,
      error: {
        code: 'MIGRATION.DATA_PROTECTION_FORBIDS',
        meta: {
          command: 'db migrate',
          operations: [
            {
              setting: 'dataLoss',
              spaceId: 'app',
              dirName,
              operationId: 'column.users.nickname.drop',
            },
          ],
        },
      },
    });
  });
});
