import type { Contract, ContractSignatureRecord } from '@internal/contract/types';
import type {
  ControlAdapterInstance,
  ControlDriverInstance,
  ControlFamilyInstance,
  DatabaseConfigRecord,
  DatabasePolicies,
  MigrationRunnerResult,
  TargetMigrationsCapability,
} from '@internal/framework-components/control';
import { databasePoliciesMovedFailure } from '@internal/framework-components/control';
import { notOk, ok } from '@internal/utils/result';
import { describe, expect, it, vi } from 'vitest';
import { executeDbInit } from '../../src/control-api/operations/db-init';
import { databaseConfig } from '../helpers/database-config';
import { stubContractSerializer } from './contract-serializer-stub';

const TEST_INVOCATION = {
  cwd: '/work/app',
  configPath: undefined,
  dbGiven: true,
  rerunArgs: ['--no-advance-ref'],
};

const DEFAULT_POLICIES: DatabasePolicies = {
  change: ['migrate', 'reconcile'],
  dataProtection: {
    dataLoss: 'data-loss-with-consent',
    accessWidening: 'access-widening-with-consent',
  },
};

const MIGRATE_ONLY = { policies: { change: ['migrate'] } };

const dummyContract = {
  formatVersion: 1,
  target: 'postgres',
  storage: { storageHash: 'dummy', tables: {}, namespaces: {} },
} as unknown as Contract;

function signatureRecord(storageHash: string): ContractSignatureRecord {
  return {
    storageHash,
    profileHash: '',
    updatedAt: new Date(0),
    invariants: [],
  };
}

function init(args: {
  readonly mode: 'plan' | 'apply';
  readonly config: DatabaseConfigRecord;
  readonly signatures?: ReadonlyMap<string, ContractSignatureRecord>;
  readonly runnerResult?: MigrationRunnerResult;
}) {
  const plan = vi.fn().mockReturnValue({
    kind: 'success',
    appliedStatements: [],
    dataLoss: [],
    accessChanges: [],
    temporaryValues: [],
    plan: {
      targetId: 'postgres',
      destination: { storageHash: 'dummy' },
      operations: [{ id: 'table.user', label: 'Create table user', operationClass: 'additive' }],
    },
  });
  const execute = vi.fn().mockResolvedValue(
    args.runnerResult ??
      ok({
        perSpaceResults: [{ space: 'app', value: { operationsPlanned: 1, operationsExecuted: 1 } }],
      }),
  );
  const migrations = {
    createPlanner: () => ({ plan }),
    createRunner: () => ({ execute }),
  } as unknown as TargetMigrationsCapability<
    'sql',
    'postgres',
    ControlFamilyInstance<'sql', unknown>
  >;
  const familyInstance = {
    familyId: 'sql',
    signatureLocation: 'prisma.signatures',
    databaseConfigLocation: 'prisma.config',
    readAllSignatures: async () => args.signatures ?? new Map(),
    readDatabaseConfig: async () => args.config,
    introspect: async () => ({ tables: {} }),
    deserializeContract: (ir: unknown) => ir as Contract,
    toOperationPreview: () => ({ statements: [] }),
  } as unknown as ControlFamilyInstance<'sql', unknown>;
  const result = executeDbInit({
    invocation: TEST_INVOCATION,
    driver: { close: vi.fn() } as unknown as ControlDriverInstance<'sql', 'postgres'>,
    adapter: {} as unknown as ControlAdapterInstance<'sql', 'postgres'>,
    familyInstance,
    contract: dummyContract,
    mode: args.mode,
    migrations,
    frameworkComponents: [],
    contractSerializer: stubContractSerializer,
    migrationsDir: '/tmp/__test-db-init-migrations',
    targetId: 'postgres',
  });
  return { result, plan, execute };
}

describe('executeDbInit, database policies', () => {
  it.each(['plan', 'apply'] as const)(
    'refuses a database that changes only through migrations, in %s mode, before it plans',
    async (mode) => {
      const { result, plan, execute } = init({ mode, config: MIGRATE_ONLY });

      expect((await result).assertNotOk().toEnvelope()).toMatchObject({
        code: 'MIGRATION.CHANGE_POLICY_FORBIDS',
        summary: "This database's change policy permits only migrations",
        why: 'The database records change: migrate, so db init may not move it.',
        meta: { spaceId: 'app', command: 'db init', change: ['migrate'] },
      });
      expect(plan).not.toHaveBeenCalled();
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it('says no migration can be planned when the signed contract is in no migration and no ref names it', async () => {
    const { result } = init({
      mode: 'apply',
      config: MIGRATE_ONLY,
      signatures: new Map([['app', signatureRecord('origin')]]),
    });

    expect((await result).assertNotOk().toEnvelope().fix).toBe(
      'No migration can be planned to move it. No ref names contract origin, and with no migrations `migration plan` starts only from `@empty` or a ref.',
    );
  });

  it('initialises a database that records no policies, checking them again before it applies', async () => {
    const { result, execute } = init({ mode: 'apply', config: { policies: undefined } });

    expect((await result).ok).toBe(true);
    expect(execute.mock.calls[0]?.[0].expectedDatabasePolicies).toEqual(DEFAULT_POLICIES);
  });

  it('advises running db init again when the policies change during the run', async () => {
    const found: DatabasePolicies = { ...DEFAULT_POLICIES, change: ['migrate'] };
    const { result } = init({
      mode: 'apply',
      config: { policies: undefined },
      runnerResult: notOk(databasePoliciesMovedFailure(DEFAULT_POLICIES, found)),
    });

    const envelope = (await result).assertNotOk().toEnvelope();
    expect({ code: envelope.code, fix: envelope.fix, nextActions: envelope.nextActions }).toEqual({
      code: 'MIGRATION.CONCURRENT_CHANGE',
      fix: 'Run `{bin} db init --no-advance-ref --db <url>` again, which checks the database anew.',
      nextActions: [
        {
          kind: 'run-command',
          label:
            'Run `{bin} db init --no-advance-ref --db <url>` again, which checks the database anew',
          command: '{bin} db init --no-advance-ref --db <url>',
        },
      ],
    });
  });

  it('says that the planned operations had nothing left to do when none of them ran', async () => {
    const { result } = init({
      mode: 'apply',
      config: databaseConfig(),
      runnerResult: ok({
        perSpaceResults: [{ space: 'app', value: { operationsPlanned: 1, operationsExecuted: 0 } }],
      }),
    });

    expect((await result).assertOk().summary).toBe(
      'The 1 planned operation(s) across 1 space(s) had nothing left to do, database signed',
    );
  });
});
