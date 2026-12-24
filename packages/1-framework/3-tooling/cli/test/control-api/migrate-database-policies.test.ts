import { rm } from 'node:fs/promises';
import type { Contract, ContractSignatureRecord } from '@internal/contract/types';
import {
  type ControlDriverInstance,
  type ControlFamilyInstance,
  type DatabaseConfigRecord,
  type DatabasePolicies,
  DEFAULT_DATABASE_POLICIES,
  type MigrationPlanOperation,
  type MigrationRunner,
  type MigrationRunnerPerSpaceOptions,
  type TargetMigrationsCapability,
} from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { computeMigrationHash } from '@internal/migration-tools/hash';
import { writeMigrationPackage } from '@internal/migration-tools/io';
import type { MigrationMetadata } from '@internal/migration-tools/metadata';
import type { NamedRef } from '@internal/migration-tools/refs';
import { blindCast } from '@internal/utils/casts';
import { ok } from '@internal/utils/result';
import { createSqlContract } from '@repo/test-utils';
import { join } from 'pathe';
import { afterEach, describe, expect, it } from 'vitest';
import { executeMigrate } from '../../src/control-api/operations/migrate';
import { databaseConfig } from '../helpers/database-config';
import { createTestProjectDir } from '../utils/test-project-dir';
import { stubContractSerializer } from './contract-serializer-stub';

const APP_CONTRACT: Contract = createSqlContract();
const APP_HEAD = APP_CONTRACT.storage.storageHash;

const CREATE_TABLE: MigrationPlanOperation = {
  id: 'table.post',
  label: 'Create table post',
  operationClass: 'additive',
};

const MIGRATE_ONLY_WRITTEN: DatabasePolicies = {
  change: ['migrate'],
  dataProtection: {
    dataLoss: 'data-loss-with-consent',
    accessWidening: 'access-widening-with-consent',
  },
};

const projectDirs: string[] = [];

afterEach(async () => {
  await Promise.all(projectDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function migrationsDirWithOneAppEdge(): Promise<string> {
  const projectDir = createTestProjectDir('migrate-database-policies');
  projectDirs.push(projectDir);
  const migrationsDir = join(projectDir, 'migrations');
  const ops = [CREATE_TABLE];
  const base: Omit<MigrationMetadata, 'migrationHash'> = {
    from: EMPTY_CONTRACT_HASH,
    to: APP_HEAD,
    providedInvariants: [],
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  await writeMigrationPackage(
    join(migrationsDir, 'app', '20260101T0000_initial'),
    { ...base, migrationHash: computeMigrationHash(base, ops) },
    ops,
  );
  return migrationsDir;
}

function signatureAt(storageHash: string): ContractSignatureRecord {
  return {
    storageHash,
    profileHash: '',
    updatedAt: new Date(0),
    invariants: [],
  };
}

function fakeFamily(
  signatures: ReadonlyMap<string, ContractSignatureRecord>,
  config: DatabaseConfigRecord | undefined,
): ControlFamilyInstance<'sql', unknown> {
  const used: Pick<
    ControlFamilyInstance<'sql', unknown>,
    | 'familyId'
    | 'deserializeContract'
    | 'readAllSignatures'
    | 'signatureLocation'
    | 'databaseConfigLocation'
    | 'accessChangesOf'
    | 'readDatabaseConfig'
  > = {
    familyId: 'sql',
    signatureLocation: 'prisma.signatures',
    databaseConfigLocation: 'the table prisma.config',
    deserializeContract: (json) =>
      blindCast<Contract, 'the snapshots in this test are written from Contract values'>(json),
    readAllSignatures: async () => signatures,
    readDatabaseConfig: async () => config ?? databaseConfig(),
    accessChangesOf: () => [],
  };
  return blindCast<
    ControlFamilyInstance<'sql', unknown>,
    'executeMigrate reads only the family members picked above'
  >(used);
}

function recordingMigrations() {
  const runnerCalls: (readonly MigrationRunnerPerSpaceOptions<'sql', 'postgres'>[])[] = [];
  const runnerCheckedPolicies: unknown[] = [];
  const runner: MigrationRunner<'sql', 'postgres'> = {
    execute: async ({ perSpaceOptions, expectedDatabasePolicies }) => {
      runnerCalls.push(perSpaceOptions);
      runnerCheckedPolicies.push(expectedDatabasePolicies);
      return ok({
        perSpaceResults: perSpaceOptions.map((option) => ({
          space: option.space,
          value: {
            operationsPlanned: option.plan.operations.length,
            operationsExecuted: option.plan.operations.length,
          },
        })),
      });
    },
  };
  const migrations = blindCast<
    TargetMigrationsCapability<'sql', 'postgres', ControlFamilyInstance<'sql', unknown>>,
    'executeMigrate only creates a runner'
  >({ createRunner: () => runner });
  return { runnerCalls, runnerCheckedPolicies, migrations };
}

async function migrate(args: {
  readonly signatures: ReadonlyMap<string, ContractSignatureRecord>;
  readonly config?: DatabaseConfigRecord;
  readonly ref?: NamedRef;
  readonly hash?: string;
  readonly permitPolicyChange?: boolean;
}) {
  const migrationsDir = await migrationsDirWithOneAppEdge();
  const { runnerCalls, runnerCheckedPolicies, migrations } = recordingMigrations();
  const result = await executeMigrate({
    driver: blindCast<
      ControlDriverInstance<'sql', 'postgres'>,
      'the family and runner fakes never touch the driver'
    >({ familyId: 'sql', targetId: 'postgres', close: async () => {} }),
    invocation: { cwd: '/work/app', configPath: undefined, dbGiven: true },
    familyInstance: fakeFamily(args.signatures, args.config),
    contract: APP_CONTRACT,
    migrations,
    frameworkComponents: [],
    contractSerializer: stubContractSerializer,
    migrationsDir,
    extensions: [],
    targetId: 'postgres',
    ...(args.ref === undefined ? {} : { target: { kind: 'ref', ref: args.ref } }),
    ...(args.hash === undefined ? {} : { target: { kind: 'hash', hash: args.hash } }),
    ...(args.permitPolicyChange === undefined
      ? {}
      : { permitPolicyChange: args.permitPolicyChange }),
  });
  return { result, runnerCalls, runnerCheckedPolicies };
}

const PRODUCTION: NamedRef = {
  name: 'production',
  hash: APP_HEAD,
  invariants: [],
  policies: { change: ['migrate'] },
};

const CHANGE_DIFFERENCE = {
  setting: 'change',
  declared: ['migrate'],
  inForce: ['migrate', 'reconcile'],
};

describe('executeMigrate, database policies', () => {
  it('refuses a ref whose policies differ before it runs anything', async () => {
    const { result, runnerCalls } = await migrate({ signatures: new Map(), ref: PRODUCTION });

    expect(result.ok ? undefined : result.failure.toEnvelope()).toMatchObject({
      code: 'MIGRATION.POLICY_MISMATCH',
      meta: { spaceId: 'app', ref: { name: 'production' }, differences: [CHANGE_DIFFERENCE] },
    });
    expect(runnerCalls).toEqual([]);
  });

  it('with consent, applies the migrations and records the ref overlaid on the policies in force', async () => {
    const { result, runnerCalls, runnerCheckedPolicies } = await migrate({
      signatures: new Map(),
      ref: PRODUCTION,
      permitPolicyChange: true,
    });

    expect({
      perSpace: runnerCalls.map((call) => call.map((o) => [o.space, o.databasePolicies])),
      checked: runnerCheckedPolicies,
    }).toEqual({
      perSpace: [[['app', MIGRATE_ONLY_WRITTEN]]],
      checked: [DEFAULT_DATABASE_POLICIES],
    });
    expect(
      result.ok
        ? {
            summary: result.value.summary,
            databasePoliciesUpdated: result.value.databasePoliciesUpdated,
          }
        : result.failure,
    ).toEqual({
      summary:
        'Applied 1 migration(s) (1 operation(s)) across 1 contract space(s); policies updated: change: migrate',
      databasePoliciesUpdated: [CHANGE_DIFFERENCE],
    });
  });

  it('runs the runner with no migrations to record the policies when nothing is pending', async () => {
    const { result, runnerCalls } = await migrate({
      signatures: new Map([['app', signatureAt(APP_HEAD)]]),
      ref: PRODUCTION,
      permitPolicyChange: true,
    });

    expect(
      runnerCalls.map((call) =>
        call.map((o) => ({
          space: o.space,
          edges: o.migrationEdges,
          operations: o.plan.operations.length,
          databasePolicies: o.databasePolicies,
        })),
      ),
    ).toEqual([
      [{ space: 'app', edges: [], operations: 0, databasePolicies: MIGRATE_ONLY_WRITTEN }],
    ]);
    expect(
      result.ok
        ? {
            summary: result.value.summary,
            migrationsApplied: result.value.migrationsApplied,
            databasePoliciesUpdated: result.value.databasePoliciesUpdated,
          }
        : result.failure,
    ).toEqual({
      summary: 'Policies updated: change: migrate',
      migrationsApplied: 0,
      databasePoliciesUpdated: [CHANGE_DIFFERENCE],
    });
  });

  it('writes nothing when the ref declares the policies already in force', async () => {
    const { result, runnerCalls } = await migrate({
      signatures: new Map([['app', signatureAt(APP_HEAD)]]),
      ref: { ...PRODUCTION, policies: { change: ['reconcile', 'migrate'] } },
    });

    expect(result.ok ? result.value.summary : result.failure).toBe('Already up to date');
    expect(runnerCalls).toEqual([]);
  });

  it("compares the ref with the policies the database's config records", async () => {
    const { result } = await migrate({
      signatures: new Map(),
      config: { policies: { change: ['migrate'] } },
      ref: PRODUCTION,
    });

    expect(result.ok ? 'ran' : result.failure.code).toBe('ran');
  });

  it('refuses a database whose change policy does not permit migrations', async () => {
    const { result, runnerCalls } = await migrate({
      signatures: new Map([['app', signatureAt(EMPTY_CONTRACT_HASH)]]),
      config: { policies: { change: ['reconcile'] } },
    });

    expect(result.ok ? undefined : result.failure.toEnvelope()).toMatchObject({
      code: 'MIGRATION.CHANGE_POLICY_FORBIDS',
      summary: "This database's change policy permits only db update",
      nextActions: [
        {
          kind: 'run-command',
          label:
            "Reconcile the database. db update drops what the target contract does not have, which may be another branch's work",
          command: `{bin} db update --to ${APP_HEAD} --db <url>`,
        },
      ],
      meta: { spaceId: 'app', command: 'db migrate', change: ['reconcile'] },
    });
    expect(runnerCalls).toEqual([]);
  });

  it('refuses a ref that would take migrations away, even with consent', async () => {
    const { result } = await migrate({
      signatures: new Map([['app', signatureAt(APP_HEAD)]]),
      ref: { ...PRODUCTION, policies: { change: ['reconcile'] } },
      permitPolicyChange: true,
    });

    expect(result.ok ? undefined : result.failure.toEnvelope()).toMatchObject({
      code: 'MIGRATION.CHANGE_POLICY_FORBIDS',
      why: 'production declares change: reconcile, so db migrate may not move it.',
      meta: { change: ['reconcile'] },
    });
  });

  it('reports policies that are not valid as corrupt policies, naming where they are recorded', async () => {
    await expect(
      migrate({
        signatures: new Map([['app', signatureAt(APP_HEAD)]]),
        config: { policies: 'strict' },
      }),
    ).rejects.toMatchObject({
      code: 'CONTRACT.DATABASE_POLICIES_CORRUPT',
      why: expect.stringContaining(
        'The policies the database records are not a valid policy declaration',
      ),
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Ask whoever owns this database to correct the policies recorded in the table prisma.config.',
        },
      ],
      meta: { databaseConfigLocation: 'the table prisma.config' },
    });
  });

  it('reports a signature outside the migration graph before it compares the policies', async () => {
    const { result, runnerCalls } = await migrate({
      signatures: new Map([['app', signatureAt('d'.repeat(64))]]),
      ref: PRODUCTION,
    });

    expect(result.ok ? undefined : result.failure.code).toBe('MIGRATION.SIGNATURE_NOT_IN_GRAPH');
    expect(runnerCalls).toEqual([]);
  });

  it.each([
    { hash: undefined, why: 'No ref was given, so there are no policies to write.' },
    { hash: APP_HEAD, why: `${APP_HEAD} is not a ref, so it declares no policies to write.` },
  ])(
    'refuses consent without a ref target before it runs anything: hash $hash',
    async ({ hash, why }) => {
      const recovery =
        'Pass a target of kind ref whose policies to write, or leave out permitPolicyChange.';
      const { result, runnerCalls } = await migrate({
        signatures: new Map(),
        ...(hash === undefined ? {} : { hash }),
        permitPolicyChange: true,
      });

      expect(result.ok ? undefined : result.failure.toEnvelope()).toEqual({
        ok: false,
        code: 'CLI.INVALID_ARGUMENTS',
        severity: 'error',
        summary: 'permitPolicyChange needs a target of kind ref',
        why,
        fix: recovery,
        nextActions: [{ kind: 'user-choice', label: recovery }],
        meta: hash === undefined ? {} : { to: hash },
      });
      expect(runnerCalls).toEqual([]);
    },
  );

  it('with consent and a ref that declares no policies, applies the migrations and records none', async () => {
    const { policies: _policies, ...withoutPolicies } = PRODUCTION;
    const { result, runnerCalls } = await migrate({
      signatures: new Map(),
      ref: withoutPolicies,
      permitPolicyChange: true,
    });

    expect({
      perSpace: runnerCalls.map((call) => call.map((o) => [o.space, o.databasePolicies])),
      result: result.ok
        ? {
            summary: result.value.summary,
            databasePoliciesUpdated: result.value.databasePoliciesUpdated,
          }
        : result.failure,
    }).toEqual({
      perSpace: [[['app', undefined]]],
      result: {
        summary: 'Applied 1 migration(s) (1 operation(s)) across 1 contract space(s)',
        databasePoliciesUpdated: undefined,
      },
    });
  });
});
