import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { ContractSourceProvider } from '@internal/config/config-types';
import type { NormalizeStorage } from '@internal/contract/hashing';
import type { Contract, LedgerEntryRecord } from '@internal/contract/types';
import type {
  ControlFamilyDescriptor,
  ControlFamilyInstance,
  ControlTargetDescriptor,
  VerifyDatabaseSchemaResult,
} from '@internal/framework-components/control';
import { PRISMA_CONTRACT_SPACE_ID } from '@internal/framework-components/control';
import { notOk, ok } from '@internal/utils/result';
import { structuredError } from '@internal/utils/structured-error';
import { createContract, timeouts } from '@repo/test-utils';
import { join } from 'pathe';
import { describe, expect, it, vi } from 'vitest';
import { createControlClient } from '../../src/control-api/client';
import type { ControlProgressEvent, EmitResult } from '../../src/control-api/types';
import { createMockComponents, createSourceProvider, emittableContract } from './client-fixtures';

const TYPES_MODULE = '@acme/orm-db/contract-types';

const TEST_INVOCATION = { cwd: '/work/app', configPath: undefined, dbGiven: false };

describe('ControlClient progress emission', () => {
  describe('verify()', () => {
    it('emits connect and verify spans when connection provided', async () => {
      const events: ControlProgressEvent[] = [];
      const { mockFamily, mockTarget, mockAdapter, mockDriverDescriptor } = createMockComponents();

      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
        driver: mockDriverDescriptor,
      });

      await client.verify({
        contract: {},
        connection: 'postgres://test',
        onProgress: (event) => events.push(event),
      });

      await client.close();

      // Should emit connect span
      const connectStart = events.find((e) => e.kind === 'spanStart' && e.spanId === 'connect');
      const connectEnd = events.find((e) => e.kind === 'spanEnd' && e.spanId === 'connect');
      expect(connectStart).toBeDefined();
      expect(connectEnd).toMatchObject({ outcome: 'ok' });

      // Should emit verify span
      const verifyStart = events.find((e) => e.kind === 'spanStart' && e.spanId === 'verify');
      const verifyEnd = events.find((e) => e.kind === 'spanEnd' && e.spanId === 'verify');
      expect(verifyStart).toBeDefined();
      expect(verifyEnd).toMatchObject({ outcome: 'ok' });

      // All events should have action = 'verify'
      for (const event of events) {
        expect(event.action).toBe('verify');
      }
    });

    it('emits only verify span when already connected', async () => {
      const events: ControlProgressEvent[] = [];
      const { mockFamily, mockTarget, mockAdapter, mockDriverDescriptor } = createMockComponents();

      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
        driver: mockDriverDescriptor,
      });

      // Connect first
      await client.connect('postgres://test');

      await client.verify({
        contract: {},
        onProgress: (event) => events.push(event),
      });

      await client.close();

      // Should NOT emit connect span
      const connectStart = events.find((e) => e.kind === 'spanStart' && e.spanId === 'connect');
      expect(connectStart).toBeUndefined();

      // Should emit verify span
      const verifyStart = events.find((e) => e.kind === 'spanStart' && e.spanId === 'verify');
      expect(verifyStart).toBeDefined();
    });
  });

  describe('schemaVerify()', () => {
    it('emits connect and schemaVerify spans when connection provided', async () => {
      const events: ControlProgressEvent[] = [];
      const { mockFamily, mockTarget, mockAdapter, mockDriverDescriptor } = createMockComponents();

      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
        driver: mockDriverDescriptor,
      });

      await client.schemaVerify({
        contract: {},
        connection: 'postgres://test',
        onProgress: (event) => events.push(event),
      });

      await client.close();

      // Should emit connect span
      const connectStart = events.find((e) => e.kind === 'spanStart' && e.spanId === 'connect');
      const connectEnd = events.find((e) => e.kind === 'spanEnd' && e.spanId === 'connect');
      expect(connectStart).toBeDefined();
      expect(connectEnd).toMatchObject({ outcome: 'ok' });

      // Should emit schemaVerify span
      const schemaVerifyStart = events.find(
        (e) => e.kind === 'spanStart' && e.spanId === 'schemaVerify',
      );
      const schemaVerifyEnd = events.find(
        (e) => e.kind === 'spanEnd' && e.spanId === 'schemaVerify',
      );
      expect(schemaVerifyStart).toBeDefined();
      expect(schemaVerifyEnd).toMatchObject({ outcome: 'ok' });

      // All events should have action = 'schemaVerify'
      for (const event of events) {
        expect(event.action).toBe('schemaVerify');
      }
    });

    it('emits error outcome when schema verification fails', async () => {
      const events: ControlProgressEvent[] = [];
      const { mockFamily, mockTarget, mockAdapter, mockDriverDescriptor, mockFamilyInstance } =
        createMockComponents();

      // Override verifySchema to return a failure
      (
        mockFamilyInstance as unknown as {
          verifySchema: () => VerifyDatabaseSchemaResult;
        }
      ).verifySchema = (): VerifyDatabaseSchemaResult => ({
        ok: false,
        summary: 'Schema mismatch',
        contract: { storageHash: 'test-hash' },
        target: { expected: 'postgres' },
        schema: {
          issues: [
            {
              path: ['root'],
            },
          ],
        },
        timings: { total: 10 },
      });

      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
        driver: mockDriverDescriptor,
      });

      await client.schemaVerify({
        contract: {},
        connection: 'postgres://test',
        onProgress: (event) => events.push(event),
      });

      await client.close();

      // Should emit schemaVerify span with error outcome
      const schemaVerifyEnd = events.find(
        (e) => e.kind === 'spanEnd' && e.spanId === 'schemaVerify',
      );
      expect(schemaVerifyEnd).toMatchObject({ outcome: 'error' });
    });
  });

  describe('dbSign()', () => {
    it('emits connect, introspect and sign spans when connection provided', async () => {
      const events: ControlProgressEvent[] = [];
      const { mockFamily, mockTarget, mockAdapter, mockDriverDescriptor } = createMockComponents();
      const contract = createContract();

      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
        driver: mockDriverDescriptor,
      });

      const result = await client.dbSign({
        contract,
        migrationsDir: '/tmp/__test-client-migrations',
        invocation: { cwd: '/work/app', configPath: undefined, dbGiven: false },
        connection: 'postgres://test',
        onProgress: (event) => events.push(event),
      });

      await client.close();

      expect(result).toEqual(
        ok({
          spaces: [
            {
              space: 'app',
              status: 'created',
              contract: {
                storageHash: contract.storage.storageHash,
                profileHash: contract.profileHash,
              },
            },
          ],
          changePolicy: ['migrate', 'reconcile'],
        }),
      );
      expect(
        events.flatMap((event) =>
          event.kind === 'spanEnd' ? [[event.spanId, event.outcome]] : [],
        ),
      ).toEqual([
        ['connect', 'ok'],
        ['introspect', 'ok'],
        ['sign', 'ok'],
      ]);
      for (const event of events) {
        expect(event.action).toBe('dbSign');
      }
    });
  });

  describe('introspect()', () => {
    it('emits connect and introspect spans when connection provided', async () => {
      const events: ControlProgressEvent[] = [];
      const { mockFamily, mockTarget, mockAdapter, mockDriverDescriptor } = createMockComponents();

      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
        driver: mockDriverDescriptor,
      });

      await client.introspect({
        connection: 'postgres://test',
        onProgress: (event) => events.push(event),
      });

      await client.close();

      // Should emit connect span
      const connectStart = events.find((e) => e.kind === 'spanStart' && e.spanId === 'connect');
      const connectEnd = events.find((e) => e.kind === 'spanEnd' && e.spanId === 'connect');
      expect(connectStart).toBeDefined();
      expect(connectEnd).toMatchObject({ outcome: 'ok' });

      // Should emit introspect span
      const introspectStart = events.find(
        (e) => e.kind === 'spanStart' && e.spanId === 'introspect',
      );
      const introspectEnd = events.find((e) => e.kind === 'spanEnd' && e.spanId === 'introspect');
      expect(introspectStart).toBeDefined();
      expect(introspectEnd).toMatchObject({ outcome: 'ok' });

      // All events should have action = 'introspect'
      for (const event of events) {
        expect(event.action).toBe('introspect');
      }
    });

    it('emits only introspect span when already connected', async () => {
      const events: ControlProgressEvent[] = [];
      const { mockFamily, mockTarget, mockAdapter, mockDriverDescriptor } = createMockComponents();

      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
        driver: mockDriverDescriptor,
      });

      // Connect first
      await client.connect('postgres://test');

      await client.introspect({
        onProgress: (event) => events.push(event),
      });

      await client.close();

      // Should NOT emit connect span
      const connectStart = events.find((e) => e.kind === 'spanStart' && e.spanId === 'connect');
      expect(connectStart).toBeUndefined();

      // Should emit introspect span
      const introspectStart = events.find(
        (e) => e.kind === 'spanStart' && e.spanId === 'introspect',
      );
      expect(introspectStart).toBeDefined();
    });
  });

  describe('emit()', () => {
    it(
      'emits resolveSource and emit spans',
      async () => {
        const events: ControlProgressEvent[] = [];
        const { mockFamily, mockTarget, mockAdapter } = createMockComponents();

        const client = createControlClient({
          family: mockFamily,
          target: mockTarget,
          adapter: mockAdapter,
          // No driver needed for emit
        });

        const result = await client.emit({
          contractConfig: {
            source: createSourceProvider(),
            output: '/tmp/contract.json',
            typesModule: TYPES_MODULE,
          },
          onProgress: (event) => events.push(event),
        });

        await client.close();

        expect(result.ok).toBe(true);

        // Should emit resolveSource span
        const resolveSourceStart = events.find(
          (e) => e.kind === 'spanStart' && e.spanId === 'resolveSource',
        );
        const resolveSourceEnd = events.find(
          (e) => e.kind === 'spanEnd' && e.spanId === 'resolveSource',
        );
        expect(resolveSourceStart).toBeDefined();
        expect(resolveSourceEnd).toMatchObject({ outcome: 'ok' });

        // Should emit emit span
        const emitStart = events.find((e) => e.kind === 'spanStart' && e.spanId === 'emit');
        const emitEnd = events.find((e) => e.kind === 'spanEnd' && e.spanId === 'emit');
        expect(emitStart).toBeDefined();
        expect(emitEnd).toMatchObject({ outcome: 'ok' });

        // All events should have action = 'emit'
        for (const event of events) {
          expect(event.action).toBe('emit');
        }
      },
      timeouts.databaseOperation,
    );

    it(
      'passes the expanded source inputs to the provider',
      async () => {
        const dir = await mkdtemp(join(tmpdir(), 'control-client-emit-'));
        try {
          const schemaPath = join(dir, 'schema.prisma');
          await writeFile(schemaPath, 'model User {}\n', 'utf-8');

          const { mockFamily, mockTarget, mockAdapter } = createMockComponents();
          const load = vi.fn<ContractSourceProvider['load']>(async () => ok(emittableContract()));
          const source = createSourceProvider(load, [schemaPath]);

          const client = createControlClient({
            family: mockFamily,
            target: mockTarget,
            adapter: mockAdapter,
          });

          const result = await client.emit({
            contractConfig: {
              source,
              output: '/tmp/contract.json',
              typesModule: TYPES_MODULE,
            },
          });

          await client.close();

          expect(result.ok).toBe(true);
          expect(load).toHaveBeenCalledWith(
            expect.objectContaining({
              resolvedInputs: [schemaPath],
            }),
          );
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      },
      timeouts.databaseOperation,
    );

    it('emits error outcome when source provider throws', async () => {
      const events: ControlProgressEvent[] = [];
      const { mockFamily, mockTarget, mockAdapter } = createMockComponents();

      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
      });

      const result = await client.emit({
        contractConfig: {
          source: createSourceProvider(async () => {
            throw new Error('Source load error');
          }),
          output: '/tmp/contract.json',
          typesModule: TYPES_MODULE,
        },
        onProgress: (event) => events.push(event),
      });

      await client.close();

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.failure.code).toBe('CONTRACT_SOURCE_INVALID');
        expect(result.failure.summary).toBe('Failed to resolve contract source');
        expect(result.failure.why).toBe('Source load error');
        expect(result.failure).not.toHaveProperty('diagnostics');
      }

      // Should emit resolveSource span with error outcome
      const resolveSourceEnd = events.find(
        (e) => e.kind === 'spanEnd' && e.spanId === 'resolveSource',
      );
      expect(resolveSourceEnd).toMatchObject({ outcome: 'error' });
    });

    it('keeps the code, meta, summary and why of a structured error the source throws', async () => {
      const { mockFamily, mockTarget, mockAdapter } = createMockComponents();
      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
      });
      const message = 'Field "Event.e": now() does not apply to codec "pg/text@1".';
      const meta = { modelName: 'Event', fieldName: 'e', reason: 'generator-not-applicable' };

      const result = await client.emit({
        contractConfig: {
          source: createSourceProvider(async () => {
            throw structuredError('CONTRACT.DEFAULT_INVALID', message, {
              why: 'The field codec binds no now() function.',
              meta,
            });
          }),
          output: '/tmp/contract.json',
          typesModule: TYPES_MODULE,
        },
      });

      await client.close();

      expect(result.ok ? undefined : result.failure).toEqual({
        code: 'CONTRACT_SOURCE_INVALID',
        summary: message,
        why: 'The field codec binds no now() function.',
        meta: { code: 'CONTRACT.DEFAULT_INVALID', ...meta },
      });
    });

    describe('a source that reports a warning', () => {
      const warning = {
        code: 'PSL_DEPRECATED_SCALAR_NAME',
        message: 'Scalar type "Int" is deprecated and will be removed; use "Int32".',
        sourceId: 'schema.prisma',
        severity: 'warning' as const,
      };

      async function emitWarningThen(
        outcome: () => ReturnType<ContractSourceProvider['load']>,
      ): Promise<EmitResult> {
        const { mockFamily, mockTarget, mockAdapter } = createMockComponents();
        const client = createControlClient({
          family: mockFamily,
          target: mockTarget,
          adapter: mockAdapter,
        });
        const result = await client.emit({
          contractConfig: {
            source: createSourceProvider(async (context) => {
              context.reportWarning?.(warning);
              return outcome();
            }),
            output: '/tmp/contract.json',
            typesModule: TYPES_MODULE,
          },
        });
        await client.close();
        return result;
      }

      it('returns it with the emitted contract', async () => {
        const result = await emitWarningThen(async () => ok(emittableContract()));

        expect(result.ok ? result.value.sourceWarnings : undefined).toEqual([warning]);
      });

      it.each([
        {
          label: 'returns diagnostics',
          code: 'CONTRACT_SOURCE_INVALID',
          outcome: async () =>
            notOk({
              summary: 'Provider failed',
              diagnostics: [
                { code: 'PSL_INVALID_MODEL', message: 'bad', sourceId: 'schema.prisma' },
              ],
            }),
        },
        {
          label: 'throws a structured error',
          code: 'CONTRACT_SOURCE_INVALID',
          outcome: async () => {
            throw structuredError('CONTRACT.DEFAULT_INVALID', 'Default refused');
          },
        },
        {
          label: 'returns a contract that cannot be emitted',
          code: 'EMIT_FAILED',
          outcome: async () => ok({} as Contract),
        },
      ])('returns it with the failure when the source then $label', async ({ code, outcome }) => {
        const result = await emitWarningThen(outcome);

        expect(result.ok ? undefined : result.failure).toMatchObject({
          code,
          sourceWarnings: [warning],
        });
      });
    });

    it('returns provider diagnostics when source provider fails', async () => {
      const { mockFamily, mockTarget, mockAdapter } = createMockComponents();
      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
      });

      const result = await client.emit({
        contractConfig: {
          source: createSourceProvider(async () =>
            notOk({
              summary: 'Provider failed',
              diagnostics: [
                {
                  code: 'PSL_INVALID_MODEL',
                  message: 'Model declaration is invalid',
                  sourceId: 'schema.prisma',
                },
              ],
            }),
          ),
          output: '/tmp/contract.json',
          typesModule: TYPES_MODULE,
        },
      });

      await client.close();

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.failure.code).toBe('CONTRACT_SOURCE_INVALID');
        expect(result.failure.diagnostics?.summary).toBe('Provider failed');
        expect(result.failure.diagnostics?.diagnostics).toEqual([
          {
            code: 'PSL_INVALID_MODEL',
            message: 'Model declaration is invalid',
            sourceId: 'schema.prisma',
          },
        ]);
      }
    });

    it('rejects a malformed source result with the check contract emit runs', async () => {
      const { mockFamily, mockTarget, mockAdapter } = createMockComponents();
      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
      });

      const result = await client.emit({
        contractConfig: {
          source: createSourceProvider(
            async () => ({}) as unknown as Awaited<ReturnType<ContractSourceProvider['load']>>,
          ),
          output: '/tmp/contract.json',
          typesModule: TYPES_MODULE,
        },
      });

      await client.close();

      expect(result.ok).toBe(false);
      expect(result.ok ? undefined : result.failure).toEqual({
        code: 'CONTRACT_SOURCE_INVALID',
        summary: 'Failed to resolve contract source',
        why: 'Contract source provider returned malformed result shape.',
        meta: undefined,
      });
    });

    it('emits error outcome when emit throws', async () => {
      const events: ControlProgressEvent[] = [];
      const { mockFamily, mockTarget, mockAdapter } = createMockComponents();

      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
      });

      const result = await client.emit({
        contractConfig: {
          // A contract with no storage envelope makes the real emitter throw.
          source: createSourceProvider(async () => ok({} as unknown as Contract)),
          output: '/tmp/contract.json',
          typesModule: TYPES_MODULE,
        },
        onProgress: (event) => events.push(event),
      });

      await client.close();

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.failure.code).toBe('EMIT_FAILED');
      }

      // Should emit emit span with error outcome
      const emitEnd = events.find((e) => e.kind === 'spanEnd' && e.spanId === 'emit');
      expect(emitEnd).toMatchObject({ outcome: 'error' });
    });
  });

  describe('dbUpdate()', () => {
    function createMockComponentsWithMigrations(
      subjects: { readonly dataLoss?: unknown[]; readonly accessChanges?: unknown[] } = {},
    ) {
      const { mockDriver, mockAdapter, mockDriverDescriptor } = createMockComponents();

      // Override family instance to return a signature (db update works with or without one)
      const mockFamilyInstance = {
        introspect: async () => ({ tables: {} }),
        deserializeContract: (ir: unknown) => ir as Contract,
        readSignature: async () => ({ storageHash: 'origin' }),
        readAllSignatures: async () => new Map(),
        readDatabaseConfig: async () => ({ policies: undefined }),
      } as unknown as ControlFamilyInstance<string, unknown>;

      const mockFamilyWithSignature = {
        familyId: 'sql',
        create: () => mockFamilyInstance,
        // biome-ignore lint/suspicious/noExplicitAny: required for mock flexibility
      } as unknown as ControlFamilyDescriptor<any, any>;

      const mockMigrations = {
        createPlanner: () => ({
          plan: () => ({
            kind: 'success',
            appliedStatements: [],
            dataLoss: subjects.dataLoss ?? [],
            accessChanges: subjects.accessChanges ?? [],
            temporaryValues: [],
            plan: {
              targetId: 'postgres',
              destination: { storageHash: 'dest' },
              operations: [
                {
                  id: 'op1',
                  label: 'Test op',
                  operationClass: 'additive',
                  sql: [],
                  prechecks: [],
                  postchecks: [],
                },
              ],
            },
          }),
        }),
        createRunner: () => ({
          execute: async () => ({
            ok: true,
            value: {
              perSpaceResults: [
                { space: 'app', value: { operationsPlanned: 1, operationsExecuted: 1 } },
              ],
            },
          }),
        }),
      };

      const mockTargetWithMigrations = {
        kind: 'target',
        targetId: 'postgres',
        familyId: 'sql',
        migrations: mockMigrations,
        // biome-ignore lint/suspicious/noExplicitAny: required for mock flexibility
      } as unknown as ControlTargetDescriptor<any, any, any>;

      return {
        mockDriver,
        mockFamilyInstance,
        mockFamilyWithSignature,
        mockTargetWithMigrations,
        mockAdapter,
        mockDriverDescriptor,
      };
    }

    it('emits connect, introspect, plan, apply spans when connection provided', async () => {
      const events: ControlProgressEvent[] = [];
      const {
        mockFamilyWithSignature,
        mockTargetWithMigrations,
        mockAdapter,
        mockDriverDescriptor,
      } = createMockComponentsWithMigrations();

      const client = createControlClient({
        family: mockFamilyWithSignature,
        target: mockTargetWithMigrations,
        adapter: mockAdapter,
        driver: mockDriverDescriptor,
      });

      const result = await client.dbUpdate({
        invocation: TEST_INVOCATION,
        contract: {
          formatVersion: 1,
          target: 'postgres',
          storage: { storageHash: 'fixture', tables: {}, namespaces: {} },
        },
        mode: 'apply',
        connection: 'postgres://test',
        migrationsDir: '/tmp/__test-client-migrations',
        answerQuestions: async () => [],
        acceptDataLoss: true,
        onProgress: (event) => events.push(event),
      });

      await client.close();

      expect(result.ok).toBe(true);

      const connectStart = events.find((e) => e.kind === 'spanStart' && e.spanId === 'connect');
      const connectEnd = events.find((e) => e.kind === 'spanEnd' && e.spanId === 'connect');
      expect(connectStart).toBeDefined();
      expect(connectEnd).toMatchObject({ outcome: 'ok' });

      const readSignatureStart = events.find(
        (e) => e.kind === 'spanStart' && e.spanId === 'readSignature',
      );
      expect(readSignatureStart).toBeUndefined();

      const planStart = events.find((e) => e.kind === 'spanStart' && e.spanId === 'plan');
      expect(planStart).toBeDefined();

      const applyEnd = events.find((e) => e.kind === 'spanEnd' && e.spanId === 'apply');
      expect(applyEnd).toMatchObject({ outcome: 'ok' });

      for (const event of events) {
        expect(event.action).toBe('dbUpdate');
      }
    });

    describe('consent options', () => {
      const USER = { kind: 'storage', name: 'user' } as const;

      async function questionsAsked(
        subjects: Parameters<typeof createMockComponentsWithMigrations>[0],
        consent: { readonly acceptDataLoss?: boolean; readonly acceptAccessChanges?: boolean },
      ) {
        const {
          mockFamilyWithSignature,
          mockTargetWithMigrations,
          mockAdapter,
          mockDriverDescriptor,
        } = createMockComponentsWithMigrations(subjects);
        const client = createControlClient({
          family: mockFamilyWithSignature,
          target: mockTargetWithMigrations,
          adapter: mockAdapter,
          driver: mockDriverDescriptor,
        });
        const asked: string[][] = [];
        const result = await client.dbUpdate({
          contract: {
            formatVersion: 1,
            target: 'postgres',
            storage: { storageHash: 'fixture', tables: {}, namespaces: {} },
          },
          mode: 'apply',
          connection: 'postgres://test',
          migrationsDir: '/tmp/__test-client-migrations',
          invocation: TEST_INVOCATION,
          ...consent,
          answerQuestions: async (questions) => {
            asked.push(questions.map(({ question }) => question));
            return questions.map(({ verbs, subject }) => ({
              verb: verbs[0] ?? 'delete',
              text: subject,
            }));
          },
        });
        await client.close();
        expect(result.ok).toBe(true);
        return asked;
      }

      it('forwards acceptDataLoss, so a data-loss question is not asked', async () => {
        const asked = await questionsAsked(
          { dataLoss: [{ operationIndex: 0, subject: USER, loss: 'drop', label: 'Test op' }] },
          { acceptDataLoss: true },
        );

        expect(asked).toEqual([[]]);
      });

      it('forwards acceptAccessChanges, so an access question is not asked', async () => {
        const asked = await questionsAsked(
          { accessChanges: [{ operationIndex: 0, subject: USER, widens: true }] },
          { acceptAccessChanges: true },
        );

        expect(asked).toEqual([[]]);
      });
    });

    it('does not fail when signature is missing', async () => {
      const { mockTargetWithMigrations, mockAdapter, mockDriverDescriptor } =
        createMockComponentsWithMigrations();

      // Override to return null signature — db update no longer requires a signature
      const noSignatureFamilyInstance = {
        introspect: async () => ({ tables: {} }),
        deserializeContract: (ir: unknown) => ir as Contract,
        readSignature: async () => null,
        readAllSignatures: async () => new Map(),
        readDatabaseConfig: async () => ({ policies: undefined }),
      } as unknown as ControlFamilyInstance<string, unknown>;

      const noSignatureFamily = {
        familyId: 'sql',
        create: () => noSignatureFamilyInstance,
        // biome-ignore lint/suspicious/noExplicitAny: required for mock flexibility
      } as unknown as ControlFamilyDescriptor<any, any>;

      const client = createControlClient({
        family: noSignatureFamily,
        target: mockTargetWithMigrations,
        adapter: mockAdapter,
        driver: mockDriverDescriptor,
      });

      const result = await client.dbUpdate({
        invocation: TEST_INVOCATION,
        contract: {
          formatVersion: 1,
          target: 'postgres',
          storage: { storageHash: 'fixture', tables: {}, namespaces: {} },
        },
        mode: 'plan',
        connection: 'postgres://test',
        migrationsDir: '/tmp/__test-client-migrations',
        answerQuestions: async () => [],
      });

      expect(result.ok).toBe(true);

      await client.close();
    });
  });

  describe('readLedger()', () => {
    it('returns journal entries from the family instance', async () => {
      const { mockFamily, mockTarget, mockAdapter, mockDriverDescriptor, mockFamilyInstance } =
        createMockComponents();

      const expectedEntries: LedgerEntryRecord[] = [
        {
          space: 'app',
          migrationName: '001_init',
          migrationHash: 'mig-init',
          from: null,
          to: 'dest',
          appliedAt: new Date('2024-06-01T12:00:00.000Z'),
          operationCount: 1,
        },
        {
          space: 'audit',
          migrationName: '001_init',
          migrationHash: 'mig-audit',
          from: null,
          to: 'audit-dest',
          appliedAt: new Date('2024-06-01T12:00:01.000Z'),
          operationCount: 2,
        },
      ];
      let capturedSpace: string | undefined;
      mockFamilyInstance.readLedger = async (options) => {
        capturedSpace = options.space;
        return expectedEntries;
      };

      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
        driver: mockDriverDescriptor,
      });

      await client.connect('postgres://test');
      const entries = await client.readLedger();
      await client.close();

      expect(capturedSpace).toBeUndefined();
      expect(entries).toEqual(expectedEntries);
    });
  });

  describe('the Prisma contract space', () => {
    const prismaRow = {
      storageHash: 'prisma-head',
      profileHash: 'profile',
      contractJson: null,
      canonicalVersion: null,
      updatedAt: new Date('2026-12-02T00:00:00.000Z'),
      appTag: null,
      meta: {},
      invariants: [],
    };
    const appRow = { ...prismaRow, storageHash: 'app-head' };

    it('is not among the signatures readAllSignatures returns', async () => {
      const { mockFamily, mockTarget, mockAdapter, mockDriverDescriptor, mockFamilyInstance } =
        createMockComponents();
      mockFamilyInstance.readAllSignatures = async () =>
        new Map([
          [PRISMA_CONTRACT_SPACE_ID, prismaRow],
          ['app', appRow],
        ]);
      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
        driver: mockDriverDescriptor,
      });

      await client.connect('postgres://test');
      const signatures = await client.readAllSignatures();
      await client.close();

      expect([...signatures]).toEqual([['app', appRow]]);
    });

    it('is not among the ledger entries readLedger returns for every space', async () => {
      const { mockFamily, mockTarget, mockAdapter, mockDriverDescriptor, mockFamilyInstance } =
        createMockComponents();
      const entry = {
        migrationName: '001_init',
        migrationHash: 'mig',
        from: null,
        to: 'dest',
        appliedAt: new Date('2026-12-02T00:00:00.000Z'),
        operationCount: 1,
      };
      mockFamilyInstance.readLedger = async () => [
        { ...entry, space: PRISMA_CONTRACT_SPACE_ID },
        { ...entry, space: 'app' },
      ];
      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
        driver: mockDriverDescriptor,
      });

      await client.connect('postgres://test');
      const entries = await client.readLedger();
      await client.close();

      expect(entries).toEqual([{ ...entry, space: 'app' }]);
    });

    it('returns its own ledger entries when asked for it by name', async () => {
      const { mockFamily, mockTarget, mockAdapter, mockDriverDescriptor, mockFamilyInstance } =
        createMockComponents();
      const entry = {
        space: PRISMA_CONTRACT_SPACE_ID,
        migrationName: '20261126T1200_create_prisma_tables',
        migrationHash: 'mig',
        from: null,
        to: 'dest',
        appliedAt: new Date('2026-12-02T00:00:00.000Z'),
        operationCount: 1,
      };
      mockFamilyInstance.readLedger = async ({ space }) =>
        space === PRISMA_CONTRACT_SPACE_ID ? [entry] : [];
      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
        driver: mockDriverDescriptor,
      });

      await client.connect('postgres://test');
      const entries = await client.readLedger(PRISMA_CONTRACT_SPACE_ID);
      await client.close();

      expect(entries).toEqual([entry]);
    });
  });

  describe('readSignature()', () => {
    it('returns signature record when signature exists', async () => {
      const { mockFamily, mockTarget, mockAdapter, mockDriverDescriptor, mockFamilyInstance } =
        createMockComponents();

      const expectedSignature = {
        storageHash: 'abc',
        profileHash: 'def',
        contractJson: null,
        canonicalVersion: 1,
        updatedAt: new Date(),
        appTag: null,
        meta: {},
        invariants: [],
      };
      mockFamilyInstance.readSignature = async () => expectedSignature;

      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
        driver: mockDriverDescriptor,
      });

      await client.connect('postgres://test');
      const signature = await client.readSignature();
      await client.close();

      expect(signature).toEqual(expectedSignature);
    });
  });

  describe('inferPslContract()', () => {
    it('delegates to family instance when capability is implemented', async () => {
      const fakeAst = { kind: 'document', namespaces: [] } as unknown;
      const { mockFamily, mockTarget, mockAdapter, mockFamilyInstance } = createMockComponents();
      (mockFamilyInstance as unknown as { inferPslContract: (ir: unknown) => unknown })[
        'inferPslContract'
      ] = (ir: unknown) => {
        void ir;
        return fakeAst;
      };

      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
      });

      const result = await client.inferPslContract({ tables: {} });
      expect(result).toBe(fakeAst);
    });

    it('returns undefined when family does not implement the capability', async () => {
      const { mockFamily, mockTarget, mockAdapter } = createMockComponents();

      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
      });

      const result = await client.inferPslContract({ tables: {} });
      expect(result).toBeUndefined();
    });
  });

  describe('toOperationPreview()', () => {
    it('delegates to family instance when capability is implemented', async () => {
      const fakePreview = {
        statements: [{ text: 'CREATE TABLE x (id int)', language: 'sql' }],
      };
      const { mockFamily, mockTarget, mockAdapter, mockFamilyInstance } = createMockComponents();
      (
        mockFamilyInstance as unknown as {
          toOperationPreview: (ops: readonly unknown[]) => unknown;
        }
      )['toOperationPreview'] = (ops: readonly unknown[]) => {
        void ops;
        return fakePreview;
      };

      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
      });

      const result = client.toOperationPreview([]);
      expect(result).toBe(fakePreview);
    });

    it('returns undefined when family does not implement the capability', async () => {
      const { mockFamily, mockTarget, mockAdapter } = createMockComponents();

      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
      });

      expect(client.toOperationPreview([])).toBeUndefined();
    });
  });

  describe('no onProgress callback', () => {
    it('does not throw when onProgress is omitted from verify', async () => {
      const { mockFamily, mockTarget, mockAdapter, mockDriverDescriptor } = createMockComponents();

      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
        driver: mockDriverDescriptor,
      });

      const result = await client.verify({
        contract: {},
        connection: 'postgres://test',
      });

      await client.close();

      expect(result.ok).toBe(true);
    });

    it('does not throw when onProgress is omitted from schemaVerify', async () => {
      const { mockFamily, mockTarget, mockAdapter, mockDriverDescriptor } = createMockComponents();

      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
        driver: mockDriverDescriptor,
      });

      const result = await client.schemaVerify({
        contract: {},
        connection: 'postgres://test',
      });

      await client.close();

      expect(result.ok).toBe(true);
    });

    it('does not throw when onProgress is omitted from dbSign', async () => {
      const { mockFamily, mockTarget, mockAdapter, mockDriverDescriptor } = createMockComponents();

      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
        driver: mockDriverDescriptor,
      });

      const result = await client.dbSign({
        contract: createContract(),
        invocation: { cwd: '/work/app', configPath: undefined, dbGiven: false },
        migrationsDir: '/tmp/__test-client-migrations',
        connection: 'postgres://test',
      });

      await client.close();

      expect(result.ok).toBe(true);
    });

    it('does not throw when onProgress is omitted from introspect', async () => {
      const { mockFamily, mockTarget, mockAdapter, mockDriverDescriptor } = createMockComponents();

      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
        driver: mockDriverDescriptor,
      });

      const result = await client.introspect({
        connection: 'postgres://test',
      });

      await client.close();

      expect(result).toBeDefined();
    });
  });

  describe('renderContractDts()', () => {
    it(
      'renders from the contract.json emit() wrote the same declarations emit() wrote',
      async () => {
        const { mockFamily, mockTarget, mockAdapter } = createMockComponents();
        const client = createControlClient({
          family: mockFamily,
          target: mockTarget,
          adapter: mockAdapter,
        });

        const emitted = await client.emit({
          contractConfig: {
            source: createSourceProvider(),
            output: '/tmp/contract.json',
            typesModule: TYPES_MODULE,
          },
        });
        const rendered = emitted.ok
          ? await client.renderContractDts({
              contract: JSON.parse(emitted.value.contractJson),
              typesModule: TYPES_MODULE,
            })
          : undefined;
        await client.close();

        expect(emitted.ok).toBe(true);
        expect(rendered?.ok).toBe(true);
        if (emitted.ok && rendered?.ok) {
          expect(rendered.value.contractDts).toContain('export type Contract');
          expect(rendered.value.contractDts).toBe(emitted.value.contractDts);
        }
      },
      timeouts.databaseOperation,
    );

    it(
      'imports the framework and family types from the module it is given',
      async () => {
        const { mockFamily, mockTarget, mockAdapter } = createMockComponents();
        const client = createControlClient({
          family: mockFamily,
          target: mockTarget,
          adapter: mockAdapter,
        });

        const rendered = await client.renderContractDts({
          contract: emittableContract(),
          typesModule: '@acme/orm-db/contract-types',
        });
        await client.close();

        expect(rendered.ok).toBe(true);
        if (rendered.ok) {
          expect(rendered.value.contractDts).toContain("from '@acme/orm-db/contract-types'");
          expect(rendered.value.contractDts).not.toContain('@internal/');
        }
      },
      timeouts.databaseOperation,
    );

    it("canonicalises with the target's normalizeStorage hook before the family re-reads the contract", async () => {
      const { mockFamily, mockTarget, mockAdapter, mockFamilyInstance } = createMockComponents();
      const markNormalized: NormalizeStorage = (storage) => ({
        ...(storage as Record<string, unknown>),
        normalized: true,
      });
      const target = {
        ...mockTarget,
        contractSerializer: { ...mockTarget.contractSerializer, normalizeStorage: markNormalized },
      } as unknown as typeof mockTarget;
      const readStorages: unknown[] = [];
      mockFamilyInstance.deserializeContract = (json: unknown) => {
        readStorages.push((json as { storage: unknown }).storage);
        return json as Contract;
      };
      const client = createControlClient({ family: mockFamily, target, adapter: mockAdapter });

      const rendered = await client.renderContractDts({
        contract: emittableContract(markNormalized),
        typesModule: TYPES_MODULE,
      });
      await client.close();

      expect({ ok: rendered.ok, lastRead: readStorages.at(-1) }).toMatchObject({
        ok: true,
        lastRead: { normalized: true },
      });
    });

    it('reports a contract the family rejects as CONTRACT_VALIDATION_FAILED', async () => {
      const { mockFamily, mockTarget, mockAdapter, mockFamilyInstance } = createMockComponents();
      mockFamilyInstance.deserializeContract = () => {
        throw new Error('storage.storageHash must be a string');
      };
      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
      });

      const rendered = await client.renderContractDts({
        contract: { storage: {} },
        typesModule: TYPES_MODULE,
      });
      await client.close();

      expect(rendered.ok).toBe(false);
      if (!rendered.ok) {
        expect(rendered.failure).toMatchObject({
          code: 'CONTRACT_VALIDATION_FAILED',
          why: 'storage.storageHash must be a string',
        });
      }
    });

    it('reports a contract whose storage hash its storage does not give as CONTRACT_VALIDATION_FAILED', async () => {
      const { mockFamily, mockTarget, mockAdapter } = createMockComponents();
      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
      });
      const contract = emittableContract();
      const placeholder = `a1b2c3d${'0'.repeat(57)}`;

      const rendered = await client.renderContractDts({
        contract: { ...contract, storage: { ...contract.storage, storageHash: placeholder } },
        typesModule: TYPES_MODULE,
      });
      await client.close();

      expect(rendered).toMatchObject({
        ok: false,
        failure: {
          code: 'CONTRACT_VALIDATION_FAILED',
          storageHashMismatch: { recorded: placeholder, computed: contract.storage.storageHash },
        },
      });
    });

    it('reports a contract the emitter refuses as RENDER_FAILED', async () => {
      const { mockFamily, mockTarget, mockAdapter, mockFamilyInstance } = createMockComponents();
      mockFamilyInstance.deserializeContract = () =>
        ({ ...emittableContract(), storage: undefined }) as unknown as Contract;
      const client = createControlClient({
        family: mockFamily,
        target: mockTarget,
        adapter: mockAdapter,
      });

      const rendered = await client.renderContractDts({
        contract: emittableContract(),
        typesModule: TYPES_MODULE,
      });
      await client.close();

      expect(rendered.ok).toBe(false);
      if (!rendered.ok) {
        expect(rendered.failure.code).toBe('RENDER_FAILED');
        expect(rendered.failure.why).toEqual(expect.any(String));
      }
    });
  });
});
