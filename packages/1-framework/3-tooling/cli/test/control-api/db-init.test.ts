import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { Contract } from '@internal/contract/types';
import {
  type ControlAdapterInstance,
  type ControlDriverInstance,
  type ControlFamilyInstance,
  migrationRunnerFailure,
  PRISMA_CONTRACT_SPACE_ID,
  type SchemaDiffIssue,
  schemaCheckWhy,
  type TargetMigrationsCapability,
} from '@internal/framework-components/control';
import { notOk, ok } from '@internal/utils/result';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { executeDbInit } from '../../src/control-api/operations/db-init';
import { databaseConfig } from '../helpers/database-config';
import { stubContractSerializer } from './contract-serializer-stub';

const TEST_INVOCATION = { cwd: '/work/app', configPath: undefined, dbGiven: false };

function createMockDriver() {
  return {
    close: vi.fn(),
  } as unknown as ControlDriverInstance<'sql', 'postgres'>;
}

function createMockFamilyInstance() {
  return {
    familyId: 'sql',
    readAllSignatures: async () => new Map(),
    readDatabaseConfig: async () => ({ policies: undefined }),
    introspect: async () => ({ tables: {} }),
    deserializeContract: (ir: unknown) => ir as Contract,
    toOperationPreview: () => ({ statements: [] }),
  } as unknown as ControlFamilyInstance<'sql', unknown>;
}

const dummyContract = {
  formatVersion: 1,
  target: 'postgres',
  storage: { storageHash: 'dummy', tables: {}, namespaces: {} },
} as unknown as Contract;

describe('executeDbInit', () => {
  describe('signatures of spaces the project does not have', () => {
    const LEFTOVER_HASH = 'a'.repeat(64);
    const UNKNOWN_HASH = 'b'.repeat(64);
    const signatureAt = (storageHash: string) => ({
      storageHash,
      profileHash: storageHash,
      invariants: [],
      meta: {},
    });
    let migrationsDir: string;

    beforeEach(async () => {
      migrationsDir = await mkdtemp(join(tmpdir(), 'db-init-leftover-'));
      await mkdir(join(migrationsDir, 'snapshots', LEFTOVER_HASH), { recursive: true });
    });

    afterEach(async () => {
      await rm(migrationsDir, { recursive: true, force: true });
    });

    function runWithSignatures(
      signatures: ReadonlyMap<string, ReturnType<typeof signatureAt>>,
      mode: 'plan' | 'apply' = 'apply',
    ) {
      const execute = vi.fn(async (options: { readonly leftoverSignatures?: unknown }) =>
        ok({
          perSpaceResults: [
            { space: 'app', value: { operationsPlanned: 0, operationsExecuted: 0 } },
          ],
          removedSignatures: options.leftoverSignatures ?? [],
        }),
      );
      const migrations = {
        createPlanner: () => ({
          plan: vi.fn().mockReturnValue({
            kind: 'success',
            appliedStatements: [],
            plan: { targetId: 'postgres', destination: { storageHash: 'dest' }, operations: [] },
          }),
        }),
        createRunner: () => ({ execute }),
      } as unknown as TargetMigrationsCapability<
        'sql',
        'postgres',
        ControlFamilyInstance<'sql', unknown>
      >;
      const result = executeDbInit({
        invocation: TEST_INVOCATION,
        driver: createMockDriver(),
        adapter: {} as unknown as ControlAdapterInstance<'sql', 'postgres'>,
        familyInstance: {
          ...createMockFamilyInstance(),
          readAllSignatures: async () => signatures,
          readDatabaseConfig: async () => databaseConfig(),
          signatureLocation: 'prisma.signatures',
        } as unknown as ControlFamilyInstance<'sql', unknown>,
        contract: dummyContract,
        mode,
        migrations,
        frameworkComponents: [],
        contractSerializer: stubContractSerializer,
        migrationsDir,
        targetId: 'postgres',
      });
      return { result, execute };
    }

    it("counts the signature of the space for Prisma's own tables as the project's", async () => {
      const { result, execute } = runWithSignatures(
        new Map([[PRISMA_CONTRACT_SPACE_ID, signatureAt(UNKNOWN_HASH)]]),
      );
      expect((await result).ok).toBe(true);
      expect(execute.mock.calls[0]?.[0]).not.toHaveProperty('leftoverSignatures');
    });

    it('removes a leftover signature in the apply and reports it', async () => {
      const { result, execute } = runWithSignatures(
        new Map([['pgvector', signatureAt(LEFTOVER_HASH)]]),
      );
      const value = await result;
      expect(execute.mock.calls[0]?.[0]).toMatchObject({
        leftoverSignatures: [{ space: 'pgvector', storageHash: LEFTOVER_HASH }],
      });
      expect(value.ok && value.value.removedSignatures).toEqual([
        { space: 'pgvector', storageHash: LEFTOVER_HASH },
      ]);
    });

    it('says in a dry run which leftover signatures an apply would remove', async () => {
      const { result, execute } = runWithSignatures(
        new Map([['pgvector', signatureAt(LEFTOVER_HASH)]]),
        'plan',
      );
      const value = await result;
      expect(execute).not.toHaveBeenCalled();
      expect(value.ok && value.value.signaturesToRemove).toEqual([
        { space: 'pgvector', storageHash: LEFTOVER_HASH },
      ]);
    });

    it('refuses a signature whose contract the repository does not hold, naming both causes', async () => {
      const { result } = runWithSignatures(new Map([['cipher', signatureAt(UNKNOWN_HASH)]]));
      const refused = result.then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(await refused).toMatchObject({
        code: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
        why: expect.stringContaining('another version of this project'),
        fix: expect.stringContaining(join('snapshots', UNKNOWN_HASH)),
        meta: { violations: [{ kind: 'orphanSignature', spaceId: 'cipher' }] },
      });
    });
  });

  it('plans from no contract, asserts no origin, gives no statements, and reports none', async () => {
    const planFn = vi.fn().mockReturnValue({
      kind: 'success',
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

    const result = await executeDbInit({
      invocation: TEST_INVOCATION,
      driver: createMockDriver(),
      adapter: {} as unknown as ControlAdapterInstance<'sql', 'postgres'>,
      familyInstance: createMockFamilyInstance(),
      contract: dummyContract,
      mode: 'plan',
      migrations,
      frameworkComponents: [],
      contractSerializer: stubContractSerializer,
      migrationsDir: '/tmp/__test-db-init-migrations',
      targetId: 'postgres',
    });

    expect(planFn).toHaveBeenCalledWith(
      expect.objectContaining({ fromContract: null, origin: null, statements: [] }),
    );
    expect(result.assertOk()).not.toHaveProperty('appliedStatements');
  });

  it('reports a runner failure with its own code, message, why and meta, the db init advice, and the runner error as cause', async () => {
    const issue: SchemaDiffIssue = {
      path: ['public', 'event', 'id'],
      expected: { id: 'id', nodeKind: 'sql-column', isEqualTo: () => false, children: () => [] },
    };
    const runnerFailure = migrationRunnerFailure(
      'MIGRATION.SCHEMA_VERIFY_FAILED',
      'Database schema does not satisfy contract',
      { why: schemaCheckWhy([issue]), meta: { schemaIssues: [issue], failingSpace: 'app' } },
    );
    const migrations = {
      createPlanner: () => ({
        plan: vi.fn().mockReturnValue({
          kind: 'success',
          appliedStatements: [],
          dataLoss: [],
          accessChanges: [],
          temporaryValues: [],
          plan: {
            targetId: 'postgres',
            destination: { storageHash: 'dest' },
            operations: [
              { id: 'table.event', label: 'Create table event', operationClass: 'additive' },
            ],
          },
        }),
      }),
      createRunner: () => ({ execute: vi.fn().mockResolvedValue(notOk(runnerFailure)) }),
    } as unknown as TargetMigrationsCapability<
      'sql',
      'postgres',
      ControlFamilyInstance<'sql', unknown>
    >;

    const result = await executeDbInit({
      invocation: TEST_INVOCATION,
      driver: createMockDriver(),
      adapter: {} as unknown as ControlAdapterInstance<'sql', 'postgres'>,
      familyInstance: createMockFamilyInstance(),
      contract: dummyContract,
      mode: 'apply',
      migrations,
      frameworkComponents: [],
      contractSerializer: stubContractSerializer,
      migrationsDir: '/tmp/__test-db-init-migrations',
      targetId: 'postgres',
    });

    const failure = result.assertNotOk();
    expect({
      code: failure.code,
      message: failure.message,
      why: failure.why,
      fix: failure.fix,
      meta: failure.meta,
    }).toEqual({
      code: 'MIGRATION.SCHEMA_VERIFY_FAILED',
      message: 'Database schema does not satisfy contract',
      why: 'The schema check after apply found: missing: public/event/id.',
      fix: 'Change the contract source to resolve the issues listed, re-run `{bin} contract emit`, then re-run `{bin} db init`.',
      meta: runnerFailure.meta,
    });
    expect(failure.cause).toBe(runnerFailure);
  });
});
