import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import type { Contract, ContractSignatureRecord } from '@internal/contract/types';
import type {
  ControlAdapterInstance,
  ControlDriverInstance,
  ControlFamilyInstance,
  MigrationPlannerResult,
  MigrationRunnerResult,
  TargetMigrationsCapability,
} from '@internal/framework-components/control';
import { migrationRunnerFailure, schemaCheckWhy } from '@internal/framework-components/control';
import { contractSnapshotDir } from '@internal/migration-tools/contract-snapshot-store';
import { InvariantError } from '@internal/utils/invariant-error';
import { notOk, ok } from '@internal/utils/result';
import { join } from 'pathe';
import { describe, expect, it, vi } from 'vitest';
import { executeDbUpdate } from '../../src/control-api/operations/db-update';
import {
  noSignatureRecovery,
  originSnapshotRecovery,
  type PlanQuestion,
} from '../../src/control-api/statements/plan-questions';
import type { ControlProgressEvent } from '../../src/control-api/types';
import { chooseAction } from '../../src/utils/next-actions';
import { databaseConfig } from '../helpers/database-config';
import { createTestProjectDir } from '../utils/test-project-dir';
import { stubContractSerializer } from './contract-serializer-stub';

const TEST_INVOCATION = { cwd: '/work/app', configPath: undefined, dbGiven: false };

const FAKE_MIGRATIONS_DIR = '/tmp/__test-db-update-migrations';

const noQuestions = async (questions: readonly PlanQuestion[]) =>
  questions.map((question) => ({ verb: 'delete' as const, text: question.subject }));

function signatureRecord(fields: {
  readonly storageHash: string;
  readonly profileHash?: string;
}): ContractSignatureRecord {
  return {
    storageHash: fields.storageHash,
    profileHash: fields.profileHash ?? '',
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
  introspect?: () => Promise<unknown>;
}) {
  return {
    familyId: 'sql',
    readAllSignatures: overrides?.readAllSignatures ?? (async () => new Map()),
    readDatabaseConfig: async () => databaseConfig(),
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

describe('executeDbUpdate', () => {
  it('succeeds on a fresh database without signature', async () => {
    const result = await executeDbUpdate({
      invocation: TEST_INVOCATION,
      driver: createMockDriver(),
      adapter: STUB_ADAPTER,
      familyInstance: createMockFamilyInstance(),
      contract: dummyContract,
      mode: 'plan',
      migrations: createMockMigrations(),
      frameworkComponents: [],
      contractSerializer: stubContractSerializer,
      migrationsDir: FAKE_MIGRATIONS_DIR,
      answerQuestions: noQuestions,
      targetId: 'postgres',
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.mode).toBe('plan');
      expect(result.value.plan.operations).toHaveLength(1);
    }
  });

  it('returns MIGRATION.PLANNING_FAILED when planner reports conflicts', async () => {
    const result = await executeDbUpdate({
      invocation: TEST_INVOCATION,
      driver: createMockDriver(),
      adapter: STUB_ADAPTER,
      familyInstance: createMockFamilyInstance({
        readAllSignatures: async () =>
          new Map([['app', signatureRecord({ storageHash: 'origin' })]]),
      }),
      contract: dummyContract,
      mode: 'plan',
      migrations: createMockMigrations({
        planResult: {
          kind: 'failure',
          conflicts: [
            {
              kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
              summary: 'Type mismatch',
            },
          ],
        },
      }),
      frameworkComponents: [],
      contractSerializer: stubContractSerializer,
      migrationsDir: FAKE_MIGRATIONS_DIR,
      answerQuestions: noQuestions,
      targetId: 'postgres',
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect({ code: result.failure.code, why: result.failure.why }).toEqual({
        code: 'MIGRATION.PLANNING_FAILED',
        why: 'Type mismatch',
      });
    }
  });

  it('returns plan result without invoking runner in plan mode', async () => {
    const execute = vi.fn();
    const migrations = createMockMigrations({
      planResult: {
        kind: 'success',
        dataLoss: [],
        accessChanges: [],
        temporaryValues: [],
        appliedStatements: [],
        plan: {
          targetId: 'postgres',
          destination: { storageHash: 'dest', profileHash: 'dest-profile' },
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
      },
      executeSpy: execute,
    });

    const result = await executeDbUpdate({
      invocation: TEST_INVOCATION,
      driver: createMockDriver(),
      adapter: STUB_ADAPTER,
      familyInstance: createMockFamilyInstance({
        readAllSignatures: async () =>
          new Map([
            [
              'app',
              signatureRecord({
                storageHash: 'origin',
                profileHash: 'origin-profile',
              }),
            ],
          ]),
      }),
      contract: dummyContract,
      mode: 'plan',
      migrations,
      frameworkComponents: [],
      contractSerializer: stubContractSerializer,
      migrationsDir: FAKE_MIGRATIONS_DIR,
      answerQuestions: noQuestions,
      targetId: 'postgres',
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.mode).toBe('plan');
      expect(result.value.plan.operations).toHaveLength(1);
      expect(result.value.plan.preview).toEqual({ statements: [] });
      expect(result.value.destination.storageHash).toBe('dest');
      expect(result.value.execution).toBeUndefined();
      expect(result.value.signature).toBeUndefined();
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it('reports a runner failure with its own code, message, why and meta, and the advice', async () => {
    const runnerFailure = migrationRunnerFailure(
      'MIGRATION.SIGNATURE_ORIGIN_MISMATCH',
      'Origin mismatch',
      { why: 'Signature drifted', meta: { drift: true, failingSpace: 'app' } },
    );
    const result = await executeDbUpdate({
      invocation: TEST_INVOCATION,
      driver: createMockDriver(),
      adapter: STUB_ADAPTER,
      familyInstance: createMockFamilyInstance({
        readAllSignatures: async () =>
          new Map([['app', signatureRecord({ storageHash: 'origin' })]]),
      }),
      contract: dummyContract,
      mode: 'apply',
      acceptDataLoss: true,
      migrations: createMockMigrations({
        runnerResult: notOk(runnerFailure),
      }),
      frameworkComponents: [],
      contractSerializer: stubContractSerializer,
      migrationsDir: FAKE_MIGRATIONS_DIR,
      answerQuestions: noQuestions,
      targetId: 'postgres',
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect({
        code: result.failure.code,
        message: result.failure.message,
        why: result.failure.why,
        nextActions: result.failure.nextActions,
        meta: result.failure.meta,
      }).toEqual({
        code: 'MIGRATION.SIGNATURE_ORIGIN_MISMATCH',
        message: 'Origin mismatch',
        why: 'Signature drifted',
        nextActions: [
          chooseAction(
            'Do what the message says, or fix what it names, then re-run `{bin} db update`',
          ),
        ],
        meta: { drift: true, failingSpace: 'app' },
      });
      expect(result.failure.cause).toBe(runnerFailure);
    }
  });

  it('hands the planner`s warnings to onPlannerWarnings when the apply fails, and keeps them out of meta', async () => {
    const warning = { kind: 'suppressed', summary: 'control policy suppressed: table "auth.x"' };
    const runnerFailure = migrationRunnerFailure('MIGRATION.EXECUTION_FAILED', 'Step failed', {
      meta: { sqlState: '42P07', failingSpace: 'app' },
    });
    const onPlannerWarnings = vi.fn();
    const result = await executeDbUpdate({
      invocation: TEST_INVOCATION,
      driver: createMockDriver(),
      adapter: STUB_ADAPTER,
      familyInstance: createMockFamilyInstance({
        readAllSignatures: async () =>
          new Map([['app', signatureRecord({ storageHash: 'origin' })]]),
      }),
      contract: dummyContract,
      mode: 'apply',
      acceptDataLoss: true,
      migrations: createMockMigrations({
        planResult: {
          kind: 'success',
          dataLoss: [],
          accessChanges: [],
          temporaryValues: [],
          appliedStatements: [],
          warnings: [warning],
          plan: {
            targetId: 'postgres',
            destination: { storageHash: 'new-hash', profileHash: 'new-profile' },
            operations: [
              { id: 'column.user.nickname', label: 'Add column', operationClass: 'additive' },
            ],
            renderTypeScript: () => '',
          },
        },
        runnerResult: notOk(runnerFailure),
      }),
      frameworkComponents: [],
      contractSerializer: stubContractSerializer,
      migrationsDir: FAKE_MIGRATIONS_DIR,
      answerQuestions: noQuestions,
      targetId: 'postgres',
      onPlannerWarnings,
    });

    expect({
      warned: onPlannerWarnings.mock.calls,
      meta: result.ok ? undefined : result.failure.meta,
    }).toEqual({ warned: [[[warning]]], meta: { sqlState: '42P07', failingSpace: 'app' } });
  });

  it('hands the planner`s warnings to onPlannerWarnings once when the apply succeeds', async () => {
    const warning = { kind: 'suppressed', summary: 'control policy suppressed: table "auth.x"' };
    const onPlannerWarnings = vi.fn();
    const result = await executeDbUpdate({
      invocation: TEST_INVOCATION,
      driver: createMockDriver(),
      adapter: STUB_ADAPTER,
      familyInstance: createMockFamilyInstance({
        readAllSignatures: async () =>
          new Map([['app', signatureRecord({ storageHash: 'origin' })]]),
      }),
      contract: dummyContract,
      mode: 'apply',
      acceptDataLoss: true,
      migrations: createMockMigrations({
        planResult: {
          kind: 'success',
          dataLoss: [],
          accessChanges: [],
          temporaryValues: [],
          appliedStatements: [],
          warnings: [warning],
          plan: {
            targetId: 'postgres',
            destination: { storageHash: 'new-hash', profileHash: 'new-profile' },
            operations: [
              { id: 'column.user.nickname', label: 'Add column', operationClass: 'additive' },
            ],
            renderTypeScript: () => '',
          },
        },
      }),
      frameworkComponents: [],
      contractSerializer: stubContractSerializer,
      migrationsDir: FAKE_MIGRATIONS_DIR,
      answerQuestions: noQuestions,
      targetId: 'postgres',
      onPlannerWarnings,
    });

    expect({ ok: result.ok, warned: onPlannerWarnings.mock.calls }).toEqual({
      ok: true,
      warned: [[[warning]]],
    });
  });

  it('lists the issues of a failed schema check in its why, and keeps the runner meta', async () => {
    const issue = {
      path: ['public', 'event', 'id'],
      expected: { id: 'id', nodeKind: 'sql-column', isEqualTo: () => false, children: () => [] },
    };
    const result = await executeDbUpdate({
      invocation: TEST_INVOCATION,
      driver: createMockDriver(),
      adapter: STUB_ADAPTER,
      familyInstance: createMockFamilyInstance({
        readAllSignatures: async () =>
          new Map([['app', signatureRecord({ storageHash: 'origin' })]]),
      }),
      contract: dummyContract,
      mode: 'apply',
      acceptDataLoss: true,
      migrations: createMockMigrations({
        runnerResult: notOk(
          migrationRunnerFailure(
            'MIGRATION.SCHEMA_VERIFY_FAILED',
            'Database schema does not satisfy contract',
            { why: schemaCheckWhy([issue]), meta: { schemaIssues: [issue], failingSpace: 'app' } },
          ),
        ),
      }),
      frameworkComponents: [],
      contractSerializer: stubContractSerializer,
      migrationsDir: FAKE_MIGRATIONS_DIR,
      answerQuestions: noQuestions,
      targetId: 'postgres',
    });

    expect(
      result.ok
        ? undefined
        : { code: result.failure.code, why: result.failure.why, meta: result.failure.meta },
    ).toEqual({
      code: 'MIGRATION.SCHEMA_VERIFY_FAILED',
      why: 'The schema check after apply found: missing: public/event/id.',
      meta: { schemaIssues: [issue], failingSpace: 'app' },
    });
  });

  it('returns success with execution stats and signature in apply mode', async () => {
    const result = await executeDbUpdate({
      invocation: TEST_INVOCATION,
      driver: createMockDriver(),
      adapter: STUB_ADAPTER,
      familyInstance: createMockFamilyInstance({
        readAllSignatures: async () =>
          new Map([
            [
              'app',
              signatureRecord({
                storageHash: 'origin',
                profileHash: 'origin-profile',
              }),
            ],
          ]),
      }),
      contract: dummyContract,
      mode: 'apply',
      acceptDataLoss: true,
      migrations: createMockMigrations({
        runnerResult: ok({
          perSpaceResults: [
            { space: 'app', value: { operationsPlanned: 2, operationsExecuted: 2 } },
          ],
        }),
      }),
      frameworkComponents: [],
      contractSerializer: stubContractSerializer,
      migrationsDir: FAKE_MIGRATIONS_DIR,
      answerQuestions: noQuestions,
      targetId: 'postgres',
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.mode).toBe('apply');
      expect(result.value.execution).toMatchObject({
        operationsPlanned: 2,
        operationsExecuted: 2,
      });
      expect(result.value.signature).toBeDefined();
      expect(result.value.signature?.storageHash).toBe('new-hash');
      expect(result.value.summary).toContain('Applied');
    }
  });

  it('returns success with 0 operations when database already matches contract', async () => {
    const result = await executeDbUpdate({
      invocation: TEST_INVOCATION,
      driver: createMockDriver(),
      adapter: STUB_ADAPTER,
      familyInstance: createMockFamilyInstance({
        readAllSignatures: async () =>
          new Map([
            [
              'app',
              signatureRecord({
                storageHash: 'current',
                profileHash: 'current-profile',
              }),
            ],
          ]),
      }),
      contract: dummyContract,
      mode: 'apply',
      migrations: createMockMigrations({
        planResult: {
          kind: 'success',
          dataLoss: [],
          accessChanges: [],
          temporaryValues: [],
          appliedStatements: [],
          plan: {
            targetId: 'postgres',
            destination: { storageHash: 'current', profileHash: 'current-profile' },
            operations: [],
            renderTypeScript: () => {
              throw new Error('not used in db update tests');
            },
          },
        },
        runnerResult: ok({
          perSpaceResults: [
            { space: 'app', value: { operationsPlanned: 0, operationsExecuted: 0 } },
          ],
        }),
      }),
      frameworkComponents: [],
      contractSerializer: stubContractSerializer,
      migrationsDir: FAKE_MIGRATIONS_DIR,
      answerQuestions: noQuestions,
      targetId: 'postgres',
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.mode).toBe('apply');
      expect(result.value.plan.operations).toHaveLength(0);
      expect(result.value.execution).toMatchObject({
        operationsPlanned: 0,
        operationsExecuted: 0,
      });
      expect(result.value.destination.storageHash).toBe('current');
      expect(result.value.summary).toContain('already matches');
    }
  });

  it('returns plan with 0 operations when database already matches contract in plan mode', async () => {
    const execute = vi.fn();
    const migrations = createMockMigrations({
      planResult: {
        kind: 'success',
        dataLoss: [],
        accessChanges: [],
        temporaryValues: [],
        appliedStatements: [],
        plan: {
          targetId: 'postgres',
          destination: { storageHash: 'same', profileHash: 'same-profile' },
          operations: [],
          renderTypeScript: () => {
            throw new Error('not used in db update tests');
          },
        },
      },
      executeSpy: execute,
    });

    const result = await executeDbUpdate({
      invocation: TEST_INVOCATION,
      driver: createMockDriver(),
      adapter: STUB_ADAPTER,
      familyInstance: createMockFamilyInstance({
        readAllSignatures: async () =>
          new Map([
            [
              'app',
              signatureRecord({
                storageHash: 'same',
                profileHash: 'same-profile',
              }),
            ],
          ]),
      }),
      contract: dummyContract,
      mode: 'plan',
      migrations,
      frameworkComponents: [],
      contractSerializer: stubContractSerializer,
      migrationsDir: FAKE_MIGRATIONS_DIR,
      answerQuestions: noQuestions,
      targetId: 'postgres',
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.mode).toBe('plan');
      expect(result.value.plan.operations).toHaveLength(0);
      expect(result.value.summary).toContain('Planned 0');
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it('allows additive, widening, and destructive operation classes', async () => {
    const planFn = vi.fn().mockReturnValue({
      kind: 'success',
      dataLoss: [],
      accessChanges: [],
      temporaryValues: [],
      appliedStatements: [],
      plan: {
        targetId: 'postgres',
        destination: { storageHash: 'dest' },
        operations: [],
      },
    });

    const migrations = {
      createPlanner: () => ({ plan: planFn }),
      createRunner: () => ({
        execute: vi.fn().mockResolvedValue(
          ok({
            perSpaceResults: [
              { space: 'app', value: { operationsPlanned: 0, operationsExecuted: 0 } },
            ],
          }),
        ),
      }),
    } as unknown as TargetMigrationsCapability<
      'sql',
      'postgres',
      ControlFamilyInstance<'sql', unknown>
    >;

    await executeDbUpdate({
      invocation: TEST_INVOCATION,
      driver: createMockDriver(),
      adapter: STUB_ADAPTER,
      familyInstance: createMockFamilyInstance({
        readAllSignatures: async () =>
          new Map([['app', signatureRecord({ storageHash: 'origin' })]]),
      }),
      contract: dummyContract,
      mode: 'plan',
      migrations,
      frameworkComponents: [],
      contractSerializer: stubContractSerializer,
      migrationsDir: FAKE_MIGRATIONS_DIR,
      answerQuestions: noQuestions,
      targetId: 'postgres',
    });

    expect(planFn).toHaveBeenCalledWith(
      expect.objectContaining({
        policy: { allowedOperationClasses: ['additive', 'widening', 'destructive'] },
        // `db update` reconciles against the live introspected schema and has
        // structural representation of "no origin contract" (AC-5).
      }),
    );
  });

  describe('questions before an apply', () => {
    const NICKNAME = { kind: 'storage', name: 'user.nickname' } as const;
    const USER = { kind: 'storage', name: 'user' } as const;

    function createDestructiveMigrations(executeSpy?: ReturnType<typeof vi.fn>) {
      return createMockMigrations({
        ...(executeSpy === undefined ? {} : { executeSpy }),
        planResult: {
          kind: 'success',
          dataLoss: [
            { operationIndex: 0, subject: NICKNAME, loss: 'drop', label: 'Drop column nickname' },
          ],
          accessChanges: [{ operationIndex: 2, subject: USER, widens: true }],
          temporaryValues: [],
          appliedStatements: [],
          plan: {
            targetId: 'postgres',
            destination: { storageHash: 'dest' },
            operations: [
              {
                id: 'dropColumn.user.nickname',
                label: 'Drop column nickname from user',
                operationClass: 'destructive',
              },
              {
                id: 'column.user.bio',
                label: 'Add column bio to user',
                operationClass: 'additive',
              },
              {
                id: 'rls.user.disable',
                label: 'Disable row-level security on user',
                operationClass: 'widening',
              },
            ],
            renderTypeScript: () => {
              throw new Error('not used in db update tests');
            },
          },
        },
        runnerResult: ok({
          perSpaceResults: [
            { space: 'app', value: { operationsPlanned: 3, operationsExecuted: 3 } },
          ],
        }),
      });
    }

    function applyInputs(overrides: Partial<Parameters<typeof executeDbUpdate>[0]> = {}) {
      return {
        driver: createMockDriver(),
        adapter: STUB_ADAPTER,
        familyInstance: createMockFamilyInstance({
          readAllSignatures: async () =>
            new Map([['app', signatureRecord({ storageHash: 'origin' })]]),
        }),
        contract: dummyContract,
        mode: 'apply' as const,
        migrations: createDestructiveMigrations(),
        frameworkComponents: [],
        contractSerializer: stubContractSerializer,
        migrationsDir: FAKE_MIGRATIONS_DIR,
        targetId: 'postgres' as const,
        answerQuestions: noQuestions,
        invocation: TEST_INVOCATION,
        ...overrides,
      };
    }

    it('names the database in the recovery steps on its first storage question when given --db', async () => {
      const asked: string[] = [];
      await executeDbUpdate(
        applyInputs({
          invocation: { ...TEST_INVOCATION, dbGiven: true },
          answerQuestions: async (questions) => {
            asked.push(...questions.map(({ question }) => question));
            return questions.map((question) => ({
              verb: question.verbs.includes('allow') ? 'allow' : 'delete',
              text: question.subject,
            }));
          },
        }),
      );

      expect(asked[0]).toContain('`prisma db update --advance-ref db --dry-run --db <url>`');
    });

    it('says to restore a snapshot that cannot be read, and numbers only the steps for when no good copy exists', async () => {
      const migrationsDir = createTestProjectDir('db-update-unreadable-origin');
      const storageHash = 'a'.repeat(64);
      const snapshot = contractSnapshotDir(migrationsDir, storageHash);
      mkdirSync(snapshot, { recursive: true });
      writeFileSync(join(snapshot, 'contract.json'), '{ damaged');
      const asked: string[] = [];
      await executeDbUpdate(
        applyInputs({
          migrationsDir,
          familyInstance: createMockFamilyInstance({
            readAllSignatures: async () => new Map([['app', signatureRecord({ storageHash })]]),
          }),
          answerQuestions: async (questions) => {
            asked.push(...questions.map(({ question }) => question));
            return questions.map((question) => ({
              verb: question.verbs.includes('allow') ? 'allow' : 'delete',
              text: question.subject,
            }));
          },
        }),
      );
      rmSync(migrationsDir, { recursive: true, force: true });

      expect(asked[0]).toContain(
        `The stored snapshot cannot be read. Restore migrations/snapshots/ from version control and run the command again. If no good copy exists:\n1. Move ${snapshot} out of migrations/snapshots/, because a snapshot that is there is never replaced.\n2. Then store the snapshot again from the contract the database is at: put the contract source back to the version the database is at.\n3. Then emit it: `,
      );
    });

    it('advises recording the contract a database with no signature is at, not putting a contract source back to one it never had', async () => {
      const asked: string[] = [];
      await executeDbUpdate(
        applyInputs({
          familyInstance: createMockFamilyInstance({ readAllSignatures: async () => new Map() }),
          answerQuestions: async (questions) => {
            asked.push(...questions.map(({ question }) => question));
            return questions.map((question) => ({
              verb: question.verbs.includes('allow') ? 'allow' : 'delete',
              text: question.subject,
            }));
          },
        }),
      );

      expect(asked[0]).toContain(noSignatureRecovery(TEST_INVOCATION));
      expect(asked[0]).not.toContain('the version the database is at');
    });

    it('asks about each loss and each access change in one batch before applying', async () => {
      const asked: { question: string; subject: string; verbs: readonly string[] }[] = [];
      const execute = vi.fn().mockResolvedValue(
        ok({
          perSpaceResults: [
            { space: 'app', value: { operationsPlanned: 3, operationsExecuted: 3 } },
          ],
        }),
      );
      const result = await executeDbUpdate(
        applyInputs({
          migrations: createDestructiveMigrations(execute),
          answerQuestions: async (questions) => {
            expect(execute).not.toHaveBeenCalled();
            asked.push(
              ...questions.map(({ question, subject, verbs }) => ({ question, subject, verbs })),
            );
            return questions.map((question) => ({
              verb: question.verbs.includes('allow') ? 'allow' : 'delete',
              text: question.subject,
            }));
          },
        }),
      );

      expect(asked).toEqual([
        {
          question: `Drop column nickname from user would lose the data in "user.nickname", named by its storage name because the origin contract is unknown; --delete loses that data.\n${originSnapshotRecovery(undefined)}`,
          subject: 'user.nickname',
          verbs: ['delete'],
        },
        {
          question:
            'Disable row-level security on user would widen who can read and write its data.',
          subject: 'user',
          verbs: ['allow'],
        },
      ]);
      expect(result.ok && result.value.appliedStatements).toEqual([
        {
          verb: 'delete',
          statement: { kind: 'delete', subject: NICKNAME },
          operationIndexes: [0],
          description: 'delete storage "user.nickname"',
        },
        {
          verb: 'allow',
          statement: { kind: 'allow', subject: USER },
          operationIndexes: [2],
          description: 'allow storage "user"',
        },
      ]);
      expect(execute).toHaveBeenCalledTimes(1);
    });

    it('takes delete and allow statements as answers without asking', async () => {
      const answerQuestions = vi.fn(noQuestions);
      const result = await executeDbUpdate(
        applyInputs({
          statements: [
            { verb: 'delete', text: 'user.nickname' },
            { verb: 'allow', text: 'user' },
          ],
          answerQuestions,
        }),
      );

      expect(result.ok).toBe(true);
      expect(answerQuestions).toHaveBeenCalledWith([], []);
    });

    it('refuses delete and allow statements that answer no question, before applying', async () => {
      const execute = vi.fn();
      const error = await executeDbUpdate(
        applyInputs({
          migrations: createDestructiveMigrations(execute),
          statements: [
            { verb: 'delete', text: 'user.nickname' },
            { verb: 'delete', text: 'Nope' },
            { verb: 'allow', text: 'user' },
            { verb: 'allow', text: 'post' },
          ],
        }),
      ).catch((caught: unknown) => caught);

      expect(error).toMatchObject({
        code: 'MIGRATION.STATEMENT_ANSWERS_NO_QUESTION',
        message: 'Statements "--delete Nope" and "--allow post" answer no question of the plan',
        why: 'A delete or allow statement consents to an operation the plan asks about, and these name no subject the plan would lose data from or change access to.',
        meta: {
          statements: [
            { verb: 'delete', text: 'Nope' },
            { verb: 'allow', text: 'post' },
          ],
          subjects: ['user.nickname', 'user'],
        },
      });
      expect(execute).not.toHaveBeenCalled();
    });

    it('answers every data-loss question with acceptDataLoss: true, and still asks about access', async () => {
      const asked: string[] = [];
      const result = await executeDbUpdate(
        applyInputs({
          acceptDataLoss: true,
          answerQuestions: async (questions) => {
            asked.push(...questions.map(({ subject }) => subject));
            return questions.map(({ subject }) => ({ verb: 'allow', text: subject }));
          },
        }),
      );

      expect(result.ok).toBe(true);
      expect(asked).toEqual(['user']);
    });

    it('answers every question with acceptDataLoss and acceptAccessChanges', async () => {
      const answerQuestions = vi.fn(noQuestions);
      const result = await executeDbUpdate(
        applyInputs({ acceptDataLoss: true, acceptAccessChanges: true, answerQuestions }),
      );

      expect(result.ok).toBe(true);
      expect(answerQuestions).toHaveBeenCalledWith(
        [],
        [
          { verb: 'delete', subject: 'user.nickname' },
          { verb: 'allow', subject: 'user' },
        ],
      );
    });

    it('rejects an answer callback that leaves a question unanswered, before applying', async () => {
      const execute = vi.fn();
      const answers = [{ verb: 'delete', text: 'user.nickname' }] as const;
      const error = await executeDbUpdate(
        applyInputs({
          migrations: createDestructiveMigrations(execute),
          answerQuestions: async () => answers,
        }),
      ).catch((caught: unknown) => caught);

      expect(error).not.toBeInstanceOf(InvariantError);
      expect(error).toMatchObject({
        code: 'MIGRATION.PLAN_ANSWER_INVALID',
        message:
          'answerQuestions gave 1 answer for 2 questions; answer each question in order, or throw to refuse.',
        meta: { questions: ['user.nickname', 'user'], answers },
      });
      expect(execute).not.toHaveBeenCalled();
    });

    it('rejects an answer the question does not accept, before applying', async () => {
      const execute = vi.fn();
      const error = await executeDbUpdate(
        applyInputs({
          migrations: createDestructiveMigrations(execute),
          answerQuestions: async () => [
            { verb: 'delete', text: 'user.nickname' },
            { verb: 'delete', text: 'user' },
          ],
        }),
      ).catch((caught: unknown) => caught);

      expect(error).not.toBeInstanceOf(InvariantError);
      expect(error).toMatchObject({
        code: 'MIGRATION.PLAN_ANSWER_INVALID',
        message:
          'answerQuestions answered "Disable row-level security on user would widen who can read and write its data." with delete, which it does not accept; it accepts allow.',
        meta: { question: 'user', verbs: ['allow'], answer: { verb: 'delete', text: 'user' } },
      });
      expect(execute).not.toHaveBeenCalled();
    });

    it('rejects an answer callback that leaves a question open with nothing that plans again, before applying', async () => {
      const execute = vi.fn();
      const answers = [undefined, { verb: 'allow', text: 'user' }] as const;
      const error = await executeDbUpdate(
        applyInputs({
          migrations: createDestructiveMigrations(execute),
          answerQuestions: async () => answers,
        }),
      ).catch((caught: unknown) => caught);

      expect(error).not.toBeInstanceOf(InvariantError);
      expect(error).toMatchObject({
        code: 'MIGRATION.PLAN_ANSWER_INVALID',
        meta: { questions: ['user.nickname', 'user'], answers },
      });
      expect(execute).not.toHaveBeenCalled();
    });

    it('rejects an answer whose text its question does not accept, before applying', async () => {
      const execute = vi.fn();
      const error = await executeDbUpdate(
        applyInputs({
          migrations: createDestructiveMigrations(execute),
          answerQuestions: async () => [
            { verb: 'delete', text: 'user.email' },
            { verb: 'allow', text: 'user' },
          ],
        }),
      ).catch((caught: unknown) => caught);

      expect(error).not.toBeInstanceOf(InvariantError);
      expect(error).toMatchObject({
        code: 'MIGRATION.PLAN_ANSWER_INVALID',
        meta: { question: 'user.nickname', answer: { verb: 'delete', text: 'user.email' } },
      });
      expect(execute).not.toHaveBeenCalled();
    });

    it.each(['backfill', 'toString'])(
      "rejects an answer whose verb %s no question asks with as the caller's error, before applying",
      async (verb) => {
        const execute = vi.fn();
        const error = await executeDbUpdate(
          applyInputs({
            migrations: createDestructiveMigrations(execute),
            answerQuestions: async () => [
              { verb, text: 'user.nickname' },
              { verb: 'allow', text: 'user' },
            ],
          }),
        ).catch((caught: unknown) => caught);

        expect(error).not.toBeInstanceOf(InvariantError);
        expect(error).toMatchObject({
          code: 'MIGRATION.PLAN_ANSWER_INVALID',
          meta: { question: 'user.nickname', answer: { verb, text: 'user.nickname' } },
        });
        expect(execute).not.toHaveBeenCalled();
      },
    );

    it('refuses, without asking, delete and allow statements that answer no question in plan mode', async () => {
      const answerQuestions = vi.fn(noQuestions);
      const error = await executeDbUpdate(
        applyInputs({
          mode: 'plan',
          answerQuestions,
          statements: [
            { verb: 'delete', text: 'user.nickname' },
            { verb: 'allow', text: 'post' },
          ],
        }),
      ).catch((caught: unknown) => caught);

      expect(error).toMatchObject({
        code: 'MIGRATION.STATEMENT_ANSWERS_NO_QUESTION',
        meta: { statements: [{ verb: 'allow', text: 'post' }] },
      });
      expect(answerQuestions).not.toHaveBeenCalled();
    });

    it('takes delete and allow statements that answer questions in plan mode', async () => {
      const result = await executeDbUpdate(
        applyInputs({
          mode: 'plan',
          statements: [
            { verb: 'delete', text: 'user.nickname' },
            { verb: 'allow', text: 'user' },
          ],
        }),
      );

      expect(result.ok).toBe(true);
    });

    it('asks nothing in plan mode, and lists the questions an apply would ask', async () => {
      const answerQuestions = vi.fn(noQuestions);
      const result = await executeDbUpdate(applyInputs({ mode: 'plan', answerQuestions }));

      expect(answerQuestions).not.toHaveBeenCalled();
      expect(
        result.ok && {
          dataLoss: result.value.dataLoss,
          accessChanges: result.value.accessChanges,
        },
      ).toEqual({
        dataLoss: [
          {
            operationIndex: 0,
            subject: NICKNAME,
            loss: 'drop',
            label: 'Drop column nickname',
            text: 'user.nickname',
          },
        ],
        accessChanges: [{ operationIndex: 2, subject: USER, widens: true, text: 'user' }],
      });
    });
  });

  it('does not disable runner execution checks in apply mode (ADR 038 idempotent replay)', async () => {
    const execute = vi.fn().mockResolvedValue(
      ok({
        perSpaceResults: [{ space: 'app', value: { operationsPlanned: 1, operationsExecuted: 1 } }],
      }),
    );
    const migrations = {
      createPlanner: () => ({
        plan: vi.fn().mockReturnValue({
          kind: 'success',
          dataLoss: [],
          accessChanges: [],
          temporaryValues: [],
          appliedStatements: [],
          plan: {
            targetId: 'postgres',
            destination: { storageHash: 'dest' },
            operations: [
              {
                id: 'column.user.nickname',
                label: 'Add column nickname on user',
                operationClass: 'additive',
              },
            ],
          },
        }),
      }),
      createRunner: () => ({
        execute,
      }),
    } as unknown as TargetMigrationsCapability<
      'sql',
      'postgres',
      ControlFamilyInstance<'sql', unknown>
    >;

    const result = await executeDbUpdate({
      invocation: TEST_INVOCATION,
      driver: createMockDriver(),
      adapter: STUB_ADAPTER,
      familyInstance: createMockFamilyInstance(),
      contract: dummyContract,
      mode: 'apply',
      acceptDataLoss: true,
      migrations,
      frameworkComponents: [],
      contractSerializer: stubContractSerializer,
      migrationsDir: FAKE_MIGRATIONS_DIR,
      answerQuestions: noQuestions,
      targetId: 'postgres',
    });

    expect(result.ok).toBe(true);
    expect(execute).toHaveBeenCalledTimes(1);
    const callArg = execute.mock.calls[0]?.[0] as unknown as {
      perSpaceOptions: ReadonlyArray<{ executionChecks?: unknown }>;
    };
    expect(callArg).toBeDefined();
    expect(callArg.perSpaceOptions.length).toBeGreaterThan(0);
    for (const opts of callArg.perSpaceOptions) {
      // Runner default = all checks enabled (ADR 038). The aggregate apply
      // primitive must not opt out — letting it do so would silently re-execute
      // operations whose postconditions are already satisfied on re-apply.
      expect(opts.executionChecks).toBeUndefined();
    }
  });

  describe('progress events', () => {
    it('emits introspect and plan spans in plan mode', async () => {
      const events: ControlProgressEvent[] = [];

      await executeDbUpdate({
        invocation: TEST_INVOCATION,
        driver: createMockDriver(),
        adapter: STUB_ADAPTER,
        familyInstance: createMockFamilyInstance(),
        contract: dummyContract,
        mode: 'plan',
        migrations: createMockMigrations(),
        frameworkComponents: [],
        contractSerializer: stubContractSerializer,
        migrationsDir: FAKE_MIGRATIONS_DIR,
        answerQuestions: noQuestions,
        targetId: 'postgres',
        onProgress: (event) => events.push(event),
      });

      const spanIds = events.map((e) => e.spanId);
      expect(spanIds).toContain('introspect');
      expect(spanIds).toContain('plan');
      expect(spanIds).not.toContain('apply');

      for (const event of events) {
        expect(event.action).toBe('dbUpdate');
      }
    });

    it('emits introspect, plan, and apply spans in apply mode', async () => {
      const events: ControlProgressEvent[] = [];

      await executeDbUpdate({
        invocation: TEST_INVOCATION,
        driver: createMockDriver(),
        adapter: STUB_ADAPTER,
        familyInstance: createMockFamilyInstance(),
        contract: dummyContract,
        mode: 'apply',
        acceptDataLoss: true,
        migrations: createMockMigrations(),
        frameworkComponents: [],
        contractSerializer: stubContractSerializer,
        migrationsDir: FAKE_MIGRATIONS_DIR,
        answerQuestions: noQuestions,
        targetId: 'postgres',
        onProgress: (event) => events.push(event),
      });

      const spanIds = events.map((e) => e.spanId);
      expect(spanIds).toContain('apply');
      expect(spanIds).toContain('introspect');
      expect(spanIds).toContain('plan');

      const applyStart = events.find((e) => e.kind === 'spanStart' && e.spanId === 'apply');
      expect(applyStart).toMatchObject({
        action: 'dbUpdate',
        label: 'Updating database across spaces',
      });

      const applyEnd = events.find((e) => e.kind === 'spanEnd' && e.spanId === 'apply');
      expect(applyEnd).toMatchObject({ outcome: 'ok' });
    });

    it('emits error outcome on plan span when planning fails', async () => {
      const events: ControlProgressEvent[] = [];

      await executeDbUpdate({
        invocation: TEST_INVOCATION,
        driver: createMockDriver(),
        adapter: STUB_ADAPTER,
        familyInstance: createMockFamilyInstance(),
        contract: dummyContract,
        mode: 'plan',
        migrations: createMockMigrations({
          planResult: { kind: 'failure', conflicts: [] },
        }),
        frameworkComponents: [],
        contractSerializer: stubContractSerializer,
        migrationsDir: FAKE_MIGRATIONS_DIR,
        answerQuestions: noQuestions,
        targetId: 'postgres',
        onProgress: (event) => events.push(event),
      });

      const planEnd = events.find((e) => e.kind === 'spanEnd' && e.spanId === 'plan');
      expect(planEnd).toMatchObject({ outcome: 'error' });
    });

    it('emits error outcome on apply span when runner fails', async () => {
      const events: ControlProgressEvent[] = [];

      await executeDbUpdate({
        invocation: TEST_INVOCATION,
        driver: createMockDriver(),
        adapter: STUB_ADAPTER,
        familyInstance: createMockFamilyInstance(),
        contract: dummyContract,
        mode: 'apply',
        acceptDataLoss: true,
        migrations: createMockMigrations({
          runnerResult: notOk(
            migrationRunnerFailure('MIGRATION.EXECUTION_FAILED', 'Failed', {
              why: 'Error',
              meta: { failingSpace: 'app' },
            }),
          ),
        }),
        frameworkComponents: [],
        contractSerializer: stubContractSerializer,
        migrationsDir: FAKE_MIGRATIONS_DIR,
        answerQuestions: noQuestions,
        targetId: 'postgres',
        onProgress: (event) => events.push(event),
      });

      const applyEnd = events.find((e) => e.kind === 'spanEnd' && e.spanId === 'apply');
      expect(applyEnd).toMatchObject({ outcome: 'error' });
    });
  });
});
