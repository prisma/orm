import type { Contract, ContractSignatureRecord } from '@internal/contract/types';
import type {
  ControlAdapterInstance,
  ControlDriverInstance,
  ControlFamilyInstance,
  DatabaseConfigRecord,
  MigrationPlannerResult,
  MigrationRunnerResult,
  TargetMigrationsCapability,
} from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import type { NamedRef } from '@internal/migration-tools/refs';
import { ok } from '@internal/utils/result';
import { describe, expect, it, vi } from 'vitest';
import { executeDbUpdate } from '../../src/control-api/operations/db-update';
import type { PlanQuestion } from '../../src/control-api/statements/plan-questions';
import { toEngineDiagnostic } from '../../src/orm/normalize-error';
import { databaseConfig } from '../helpers/database-config';
import { stubContractSerializer } from './contract-serializer-stub';

const TEST_INVOCATION = { cwd: '/work/app', configPath: undefined, dbGiven: false };

const FAKE_MIGRATIONS_DIR = '/tmp/__test-db-update-migrations';

const noQuestions = async (questions: readonly PlanQuestion[]) =>
  questions.map((question) => ({ verb: 'delete' as const, text: question.subject }));

function signatureRecord(storageHash = 'origin'): ContractSignatureRecord {
  return {
    storageHash,
    profileHash: '',
    updatedAt: new Date(0),
    invariants: [],
  };
}

function createMockDriver() {
  return {
    close: vi.fn(),
    databaseName: async () => 'appdb',
  } as unknown as ControlDriverInstance<'sql', 'postgres'>;
}

const STUB_ADAPTER = {} as unknown as ControlAdapterInstance<'sql', 'postgres'>;

function createMockFamilyInstance(overrides?: {
  readAllSignatures?: () => Promise<ReadonlyMap<string, ContractSignatureRecord>>;
  config?: DatabaseConfigRecord;
  introspect?: () => Promise<unknown>;
}) {
  return {
    familyId: 'sql',
    signatureLocation: 'prisma.signatures',
    readAllSignatures: overrides?.readAllSignatures ?? (async () => new Map()),
    readDatabaseConfig: async () => overrides?.config ?? databaseConfig(),
    introspect: overrides?.introspect ?? (async () => ({ tables: {} })),
    deserializeContract: (ir: unknown) => ir as Contract,
    // Stub `OperationPreviewCapable` so the plan path produces an empty
    // preview when no operations carry SQL execute steps.
    toOperationPreview: () => ({ statements: [] }),
  } as unknown as ControlFamilyInstance<'sql', unknown>;
}

function createMockMigrations(overrides?: {
  planResult?: MigrationPlannerResult;
  runnerResult?: MigrationRunnerResult;
  executeSpy?: ReturnType<typeof vi.fn>;
}) {
  const planResult: MigrationPlannerResult = overrides?.planResult ?? {
    kind: 'success',
    dataLoss: [],
    accessChanges: [],
    temporaryValues: [],
    appliedStatements: [],
    plan: {
      targetId: 'postgres',
      destination: { storageHash: 'new-hash', profileHash: 'new-profile' },
      operations: [
        {
          id: 'column.user.nickname',
          label: 'Add column nickname on user',
          operationClass: 'additive',
        },
      ],
      renderTypeScript: () => {
        throw new Error('not used in db update tests');
      },
    },
  };

  const opsExecuted = overrides?.runnerResult ?? null;
  const runnerResult: MigrationRunnerResult =
    opsExecuted ??
    ok({
      perSpaceResults: [
        {
          space: 'app',
          value: {
            operationsPlanned:
              planResult.kind === 'success' ? planResult.plan.operations.length : 0,
            operationsExecuted:
              planResult.kind === 'success' ? planResult.plan.operations.length : 0,
          },
        },
      ],
    });

  const execute = overrides?.executeSpy ?? vi.fn().mockResolvedValue(runnerResult);

  return {
    createPlanner: () => ({
      plan: vi.fn().mockReturnValue(planResult),
    }),
    createRunner: () => ({
      execute,
    }),
  } as unknown as TargetMigrationsCapability<
    'sql',
    'postgres',
    ControlFamilyInstance<'sql', unknown>
  >;
}

const dummyContract = {
  formatVersion: 1,
  target: 'postgres',
  storage: { storageHash: 'dummy', tables: {}, namespaces: {} },
} as unknown as Contract;

const MIGRATE_ONLY = { policies: { change: ['migrate'] } };

function update(args: {
  readonly mode: 'plan' | 'apply';
  readonly signatures: ReadonlyMap<string, ContractSignatureRecord>;
  readonly config?: DatabaseConfigRecord;
  readonly ref?: NamedRef;
  readonly permitPolicyChange?: boolean;
  readonly executeSpy?: ReturnType<typeof vi.fn>;
}) {
  return executeDbUpdate({
    invocation: TEST_INVOCATION,
    driver: createMockDriver(),
    adapter: STUB_ADAPTER,
    familyInstance: createMockFamilyInstance({
      readAllSignatures: async () => args.signatures,
      ...(args.config === undefined ? {} : { config: args.config }),
    }),
    contract: dummyContract,
    mode: args.mode,
    migrations: createMockMigrations(
      args.executeSpy === undefined ? undefined : { executeSpy: args.executeSpy },
    ),
    frameworkComponents: [],
    contractSerializer: stubContractSerializer,
    migrationsDir: FAKE_MIGRATIONS_DIR,
    answerQuestions: noQuestions,
    targetId: 'postgres',
    ...(args.ref === undefined ? {} : { ref: args.ref }),
    ...(args.permitPolicyChange === undefined
      ? {}
      : { permitPolicyChange: args.permitPolicyChange }),
  });
}

const RECOVERY =
  'No migration can be planned to move it. No ref names contract origin, and with no migrations `migration plan` starts only from `@empty` or a ref.';

describe('executeDbUpdate, database policies', () => {
  it.each(['plan', 'apply'] as const)(
    'refuses a database that changes only through migrations, in %s mode, before it plans',
    async (mode) => {
      const execute = vi.fn();
      const result = await update({
        mode,
        signatures: new Map([['app', signatureRecord()]]),
        config: MIGRATE_ONLY,
        executeSpy: execute,
      });

      expect(result.ok ? undefined : result.failure.toEnvelope()).toEqual({
        ok: false,
        code: 'MIGRATION.CHANGE_POLICY_FORBIDS',
        severity: 'error',
        summary: "This database's change policy permits only migrations",
        why: 'The database records change: migrate, so db update may not move it.',
        fix: RECOVERY,
        nextActions: [{ kind: 'user-choice', label: RECOVERY }],
        meta: { spaceId: 'app', command: 'db update', change: ['migrate'] },
      });
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it('advises no db sign for a database with no signature whose change policy permits only migrations', async () => {
    const result = await update({ mode: 'plan', signatures: new Map(), config: MIGRATE_ONLY });

    const envelope = result.ok ? undefined : result.failure.toEnvelope();
    expect(envelope).toMatchObject({
      code: 'MIGRATION.CHANGE_POLICY_FORBIDS',
      fix: expect.stringContaining(
        "This database's change policy permits only migrations, so `db sign` cannot adopt it: if it is not empty, report it to whoever owns the database",
      ),
    });
    expect(JSON.stringify(envelope)).not.toMatch(
      /\{bin\} db sign|db sign <|--force|--permit-policy-change/,
    );
    const shown = result.ok ? [] : (toEngineDiagnostic(result.failure).nextActions ?? []);
    expect(shown.map((action) => action.label)).toEqual([
      expect.stringContaining(
        'so `db sign` cannot adopt it: if it is not empty, report it to whoever owns the database',
      ),
    ]);
  });

  it('offers db sign when the database permits it and only the ref it is given declares migrations only', async () => {
    const result = await update({
      mode: 'plan',
      signatures: new Map(),
      ref: { name: 'production', hash: 'dummy', invariants: [], policies: { change: ['migrate'] } },
      permitPolicyChange: true,
    });

    const envelope = result.ok ? undefined : result.failure.toEnvelope();
    expect(envelope).toMatchObject({ code: 'MIGRATION.CHANGE_POLICY_FORBIDS' });
    expect(envelope?.fix).toContain('record it with `{bin} db sign');
    expect(envelope?.fix).not.toContain('cannot adopt it');
  });

  it('ends the plan it advises at the ref db update was given', async () => {
    const result = await update({
      mode: 'plan',
      signatures: new Map([['app', signatureRecord(EMPTY_CONTRACT_HASH)]]),
      config: MIGRATE_ONLY,
      ref: { name: 'dev', hash: 'dummy', invariants: [] },
    });

    expect(result.ok ? undefined : result.failure.toEnvelope().fix).toBe(
      'Author a migration with `{bin} migration plan --from @empty --to dev`; then run the migration.ts that plan writes with `node <migration directory>/migration.ts`; then run `{bin} db migrate --to dev`.',
    );
  });

  it('refuses a ref whose policies differ without consent', async () => {
    const result = await update({
      mode: 'plan',
      signatures: new Map(),
      ref: { name: 'dev', hash: 'dummy', invariants: [], policies: { change: ['reconcile'] } },
    });

    expect(result.ok ? undefined : result.failure.toEnvelope()).toMatchObject({
      code: 'MIGRATION.POLICY_MISMATCH',
      meta: {
        spaceId: 'app',
        ref: { name: 'dev' },
        differences: [
          { setting: 'change', declared: ['reconcile'], inForce: ['migrate', 'reconcile'] },
        ],
      },
    });
  });

  it('with consent, records the ref overlaid on the policies in force', async () => {
    const execute = vi.fn().mockResolvedValue(
      ok({
        perSpaceResults: [{ space: 'app', value: { operationsPlanned: 1, operationsExecuted: 1 } }],
      }),
    );
    const result = await update({
      mode: 'apply',
      signatures: new Map(),
      ref: {
        name: 'dev',
        hash: 'dummy',
        invariants: [],
        policies: { dataProtection: { dataLoss: 'data-loss-permitted' } },
      },
      permitPolicyChange: true,
      executeSpy: execute,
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
        'Applied 1 operation(s) across 1 space(s), signature updated; policies updated: dataProtection.dataLoss: data-loss-permitted',
      databasePoliciesUpdated: [
        {
          setting: 'dataProtection.dataLoss',
          declared: 'data-loss-permitted',
          inForce: 'data-loss-with-consent',
        },
      ],
    });
    expect(execute.mock.calls[0]?.[0].perSpaceOptions[0].databasePolicies).toEqual({
      change: ['migrate', 'reconcile'],
      dataProtection: {
        dataLoss: 'data-loss-permitted',
        accessWidening: 'access-widening-with-consent',
      },
    });
  });

  it('adds the policies as a sentence of their own when the run only signed the database', async () => {
    const execute = vi.fn().mockResolvedValue(
      ok({
        perSpaceResults: [{ space: 'app', value: { operationsPlanned: 0, operationsExecuted: 0 } }],
      }),
    );
    const result = await update({
      mode: 'apply',
      signatures: new Map(),
      ref: { name: 'dev', hash: 'dummy', invariants: [], policies: { change: ['reconcile'] } },
      permitPolicyChange: true,
      executeSpy: execute,
    });

    expect(result.ok ? result.value.summary : result.failure).toBe(
      'The storage the contract describes changed. Prisma compared the schema, not the stored data, and planned no operation for it, so none ran and the database was signed with the new contract. No storage entity changed; what changed is storage.namespaces, storage.tables. Policies updated: change: reconcile.',
    );
  });

  describe('a run in which every planned operation had nothing left to do', () => {
    const foundDone = () =>
      vi.fn().mockResolvedValue(
        ok({
          perSpaceResults: [
            { space: 'app', value: { operationsPlanned: 1, operationsExecuted: 0 } },
          ],
        }),
      );

    it('says so when the run signed another contract than the one on record', async () => {
      const result = await update({
        mode: 'apply',
        signatures: new Map(),
        executeSpy: foundDone(),
      });

      expect(result.assertOk()).toMatchObject({
        execution: { operationsPlanned: 1, operationsExecuted: 0 },
        summary:
          'The 1 planned operation(s) had nothing left to do, so none ran and the database was signed with the new contract. No storage entity changed; what changed is storage.namespaces, storage.tables.',
      });
    });

    it('says so when the contract on record is the one signed again', async () => {
      const result = await update({
        mode: 'apply',
        signatures: new Map([['app', signatureRecord('new-hash')]]),
        executeSpy: foundDone(),
      });

      expect(result.assertOk().summary).toBe(
        'The 1 planned operation(s) across 1 space(s) had nothing left to do, signature updated',
      );
    });

    it('adds the policies that it updated', async () => {
      const result = await update({
        mode: 'apply',
        signatures: new Map([['app', signatureRecord('new-hash')]]),
        ref: { name: 'dev', hash: 'dummy', invariants: [], policies: { change: ['reconcile'] } },
        permitPolicyChange: true,
        executeSpy: foundDone(),
      });

      expect(result.assertOk().summary).toBe(
        'The 1 planned operation(s) across 1 space(s) had nothing left to do, signature updated; policies updated: change: reconcile',
      );
    });
  });

  it('records no policies when a run gives none', async () => {
    const execute = vi.fn().mockResolvedValue(
      ok({
        perSpaceResults: [{ space: 'app', value: { operationsPlanned: 1, operationsExecuted: 1 } }],
      }),
    );
    const result = await update({ mode: 'apply', signatures: new Map(), executeSpy: execute });

    expect(execute.mock.calls[0]?.[0].perSpaceOptions[0]).not.toHaveProperty('databasePolicies');
    expect(result.ok ? result.value : result.failure).not.toHaveProperty('databasePoliciesUpdated');
  });

  it('refuses a ref that names another contract than the one it reconciles to as invalid arguments, before it reads the database', async () => {
    const readAllSignatures = vi.fn();
    const result = await executeDbUpdate({
      invocation: TEST_INVOCATION,
      driver: createMockDriver(),
      adapter: STUB_ADAPTER,
      familyInstance: createMockFamilyInstance({ readAllSignatures }),
      contract: dummyContract,
      mode: 'plan',
      migrations: createMockMigrations(),
      frameworkComponents: [],
      contractSerializer: stubContractSerializer,
      migrationsDir: FAKE_MIGRATIONS_DIR,
      answerQuestions: noQuestions,
      targetId: 'postgres',
      ref: { name: 'dev', hash: 'elsewhere', invariants: [] },
    });

    expect(result.ok ? undefined : result.failure.toEnvelope()).toEqual({
      ok: false,
      code: 'CLI.INVALID_ARGUMENTS',
      severity: 'error',
      summary: 'The ref names another contract than the one db update reconciles to',
      why: 'db update was given ref "dev" at elsewhere, but the contract it reconciles to is dummy.',
      fix: 'Pass the contract the ref names, or a ref whose hash is dummy.',
      nextActions: [
        {
          kind: 'user-choice',
          label: 'Pass the contract the ref names, or a ref whose hash is dummy.',
        },
      ],
      meta: { ref: { name: 'dev', hash: 'elsewhere' }, contractStorageHash: 'dummy' },
    });
    expect(readAllSignatures).not.toHaveBeenCalled();
  });

  it('refuses consent without a ref before it runs anything', async () => {
    const recovery = 'Pass the ref whose policies to write, or leave out permitPolicyChange.';
    const execute = vi.fn();
    const result = await update({
      mode: 'apply',
      signatures: new Map(),
      permitPolicyChange: true,
      executeSpy: execute,
    });

    expect(result.ok ? undefined : result.failure.toEnvelope()).toEqual({
      ok: false,
      code: 'CLI.INVALID_ARGUMENTS',
      severity: 'error',
      summary: 'permitPolicyChange needs a ref',
      why: 'No ref was given, so there are no policies to write.',
      fix: recovery,
      nextActions: [{ kind: 'user-choice', label: recovery }],
      meta: {},
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it('with consent and a ref that declares no policies, applies the plan and records none', async () => {
    const execute = vi.fn().mockResolvedValue(
      ok({
        perSpaceResults: [{ space: 'app', value: { operationsPlanned: 1, operationsExecuted: 1 } }],
      }),
    );
    const result = await update({
      mode: 'apply',
      signatures: new Map(),
      ref: { name: 'dev', hash: 'dummy', invariants: [] },
      permitPolicyChange: true,
      executeSpy: execute,
    });

    expect(execute.mock.calls[0]?.[0].perSpaceOptions[0]).not.toHaveProperty('databasePolicies');
    expect(
      result.ok
        ? {
            summary: result.value.summary,
            databasePoliciesUpdated: result.value.databasePoliciesUpdated,
          }
        : result.failure,
    ).toEqual({
      summary: 'Applied 1 operation(s) across 1 space(s), signature updated',
      databasePoliciesUpdated: undefined,
    });
  });
});
