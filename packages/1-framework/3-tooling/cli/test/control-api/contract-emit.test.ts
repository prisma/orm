import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PrismaConfig } from '@internal/config/config-types';
import type { Contract } from '@internal/contract/types';
import type { EmitResult } from '@internal/emitter';
import { CliStructuredError } from '@internal/errors/control';
import { contractSnapshotDir } from '@internal/migration-tools/contract-snapshot-store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { executeContractEmit } from '../../src/control-api/operations/contract-emit';
import type { ContractEmitOptions } from '../../src/control-api/types';
import { disposeEmitQueue } from '../../src/utils/emit-queue';
import { chooseAction } from '../../src/utils/next-actions';

const mockedEmit = vi.fn<typeof import('@internal/emitter')['emit']>();

const emitDependencies = { emit: mockedEmit };

function executeContractEmitWithMock(options: ContractEmitOptions) {
  return executeContractEmit(options, emitDependencies);
}

const TYPES_MODULE = '@acme/orm-db/contract-types';

const stubDescriptor = (kind: string, id: string) => ({
  kind,
  id,
  version: '0.0.1',
});

function mockConfigWithContract(contractOverrides: Record<string, unknown>) {
  return {
    family: stubDescriptor('family', 'test'),
    target: stubDescriptor('target', 'test'),
    contract: { typesModule: TYPES_MODULE, ...contractOverrides },
  } as unknown as PrismaConfig;
}

function createSourceProvider(load: () => Promise<unknown>): {
  readonly format: 'typescript';
  readonly inputs?: readonly string[];
  load: () => Promise<unknown>;
} {
  return { format: 'typescript', load };
}

function createMockContract(): Contract {
  return {
    requiredCapabilities: [],
    extensions: {},
  } as unknown as Contract;
}

function createEmitResult(generation: string): EmitResult {
  return {
    storageHash: 'd'.repeat(64),
    profileHash: `profile-${generation}`,
    contractJson: JSON.stringify({ generation }),
    contractDts: `export type Generation = '${generation}';\n`,
  };
}

function createSuccessfulConfig(output: string) {
  const familyInstance = {
    deserializeContract: vi.fn(),
  };

  return {
    family: {
      id: 'family:test',
      version: '0.0.1',
      familyId: 'test-family',
      emission: {},
      create: () => familyInstance,
    },
    target: {
      kind: 'target',
      id: 'target:test',
      version: '0.0.1',
      familyId: 'test-family',
      targetId: 'test-target',
      contractSerializer: {
        serializeContract: (contract: unknown) => contract,
        deserializeContract: (json: unknown) => json,
        normalizeStorage: (storage: unknown) => storage,
      },
    },
    adapter: {
      kind: 'adapter',
      id: 'adapter:test',
      version: '0.0.1',
      familyId: 'test-family',
      targetId: 'test-target',
    },
    extensions: [],
    contract: {
      source: createSourceProvider(async () => ({
        ok: true as const,
        value: createMockContract(),
      })),
      output,
      typesModule: TYPES_MODULE,
    },
  } as unknown as PrismaConfig;
}

describe('executeContractEmit', () => {
  let tmpDir = '';

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'contract-emit-'));
    mockedEmit.mockReset();
  });

  afterEach(async () => {
    if (tmpDir.length > 0) {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  function emitOptions(config: PrismaConfig, configPath = 'prisma.config.ts') {
    return { config, cwd: tmpDir, configPath };
  }

  it('throws when the config declares no contract section', async () => {
    const config = {
      family: stubDescriptor('family', 'test'),
    } as unknown as PrismaConfig;
    await expect(executeContractEmitWithMock(emitOptions(config))).rejects.toThrow();
  });

  it('respects signal cancellation before starting', async () => {
    await expect(
      executeContractEmitWithMock({
        ...emitOptions(mockConfigWithContract({ output: './src/prisma/contract.json' })),
        signal: AbortSignal.abort(),
      }),
    ).rejects.toSatisfy((error: unknown) => error instanceof Error && error.name === 'AbortError');
  });

  it('preserves AbortError from contract source provider', async () => {
    await expect(
      executeContractEmitWithMock(
        emitOptions(
          mockConfigWithContract({
            source: createSourceProvider(async () => {
              throw new DOMException('Aborted by test', 'AbortError');
            }),
            output: './src/prisma/contract.json',
          }),
        ),
      ),
    ).rejects.toSatisfy((error: unknown) => error instanceof Error && error.name === 'AbortError');
  });

  describe.each([
    {
      label: 'rejects non-provider source object',
      source: { invalid: true },
      expectedCode: undefined,
      expectedSubstring: 'valid source provider object',
    },
    {
      label: 'translates provider failure result to runtime error',
      source: createSourceProvider(async () => ({
        ok: false,
        failure: {
          summary: 'Provider parse failed',
          diagnostics: [
            { code: 'PSL_PARSE_ERROR', message: 'Unexpected token', sourceId: 'schema.prisma' },
          ],
          meta: { sourceId: 'schema.prisma' },
        },
      })),
      expectedCode: 'CONTRACT.SOURCE_LOAD_FAILED',
      expectedSubstring: 'Provider parse failed',
    },
    ...[undefined, 42].map((sourceId) => ({
      label: `rejects diagnostic with invalid sourceId ${sourceId}`,
      source: createSourceProvider(async () => ({
        ok: false,
        failure: {
          summary: 'Provider parse failed',
          diagnostics: [{ code: 'PSL_PARSE_ERROR', message: 'Unexpected token', sourceId }],
        },
      })),
      expectedCode: 'CONTRACT.SOURCE_LOAD_FAILED',
      expectedSubstring: 'each diagnostic must include a string sourceId',
    })),
    {
      label: 'rejects malformed failure result',
      source: createSourceProvider(async () => ({ ok: false }) as unknown),
      expectedCode: 'CONTRACT.SOURCE_LOAD_FAILED',
      expectedSubstring: 'malformed failure result',
    },
    {
      label: 'rejects malformed success result',
      source: createSourceProvider(async () => ({ ok: true }) as unknown),
      expectedCode: 'CONTRACT.SOURCE_LOAD_FAILED',
      expectedSubstring: 'malformed success result',
    },
    {
      label: 'rejects a success result whose value is undefined',
      source: createSourceProvider(async () => ({ ok: true, value: undefined }) as unknown),
      expectedCode: 'CONTRACT.SOURCE_LOAD_FAILED',
      expectedSubstring: 'malformed success result',
    },
    {
      label: 'rejects a success result whose value is null',
      source: createSourceProvider(async () => ({ ok: true, value: null }) as unknown),
      expectedCode: 'CONTRACT.SOURCE_LOAD_FAILED',
      expectedSubstring: 'malformed success result',
    },
  ])('source provider validation', ({ label, source, expectedCode, expectedSubstring }) => {
    it(label, async () => {
      await expect(
        executeContractEmitWithMock(
          emitOptions(mockConfigWithContract({ source, output: './src/prisma/contract.json' })),
        ),
      ).rejects.toSatisfy((error: unknown) => {
        if (!(error instanceof Error)) return false;
        const why = (error as { why?: unknown }).why;
        if (typeof why !== 'string' || !why.includes(expectedSubstring)) return false;
        if (expectedCode !== undefined) {
          return (error as { code?: unknown }).code === expectedCode;
        }
        return true;
      });
    });
  });

  describe('a source that fails with diagnostics', () => {
    const sourceDiagnostics = [
      {
        code: 'PSL.FIXTURE_VIEW_UNSUPPORTED',
        message: 'View "ActiveUsers" is not supported; Prisma 8 has no views.',
        sourceId: 'prisma/schema.prisma',
        span: {
          start: { offset: 80, line: 9, column: 1 },
          end: { offset: 90, line: 9, column: 11 },
        },
      },
      { code: 'PSL.FIXTURE_SCHEMA_READ_FAILED', message: 'ENOENT', sourceId: 'prisma/schema' },
      { code: 'PSL_PARSE_ERROR', message: 'Unexpected token', sourceId: 'prisma/models.prisma' },
    ];

    function emitFailure(): Promise<unknown> {
      const source = createSourceProvider(async () => ({
        ok: false,
        failure: {
          summary: 'Source interpretation failed',
          diagnostics: sourceDiagnostics,
          meta: { schemaPath: 'prisma/schema.prisma' },
        },
      }));
      return executeContractEmitWithMock(
        emitOptions(mockConfigWithContract({ source, output: './src/prisma/contract.json' })),
      ).then(
        () => expect.unreachable('contract emit succeeded'),
        (error: unknown) => error,
      );
    }

    it('fails with CONTRACT.SOURCE_LOAD_FAILED', async () => {
      expect(await emitFailure()).toMatchObject({
        code: 'CONTRACT.SOURCE_LOAD_FAILED',
        why: 'Source interpretation failed',
        nextActions: [
          chooseAction('Edit the source where each finding points, then run the command again.'),
        ],
      });
    });

    it('reports a dotted source code as the finding code, and wraps an undotted one', async () => {
      expect(await emitFailure()).toHaveProperty('diagnostics', [
        {
          code: 'PSL.FIXTURE_VIEW_UNSUPPORTED',
          severity: 'error',
          summary:
            'prisma/schema.prisma:9:1 View "ActiveUsers" is not supported; Prisma 8 has no views.',
          nextActions: [],
          where: { path: 'prisma/schema.prisma', line: 9 },
        },
        {
          code: 'PSL.FIXTURE_SCHEMA_READ_FAILED',
          severity: 'error',
          summary: 'prisma/schema ENOENT',
          nextActions: [],
          where: { path: 'prisma/schema' },
        },
        {
          code: 'CONTRACT.SOURCE_DIAGNOSTIC',
          severity: 'error',
          summary: 'prisma/models.prisma PSL_PARSE_ERROR: Unexpected token',
          nextActions: [],
          where: { path: 'prisma/models.prisma' },
          meta: { code: 'PSL_PARSE_ERROR' },
        },
      ]);
    });

    it('names a file under the working directory by its relative path', async () => {
      const source = createSourceProvider(async () => ({
        ok: false,
        failure: {
          summary: 'Source interpretation failed',
          diagnostics: [
            {
              code: 'PSL_UNSUPPORTED_FIELD_TYPE',
              message: 'Field "P6.big" has type "BigInt"',
              sourceId: `${tmpDir}/prisma/schema.prisma`,
              span: {
                start: { offset: 4, line: 5, column: 3 },
                end: { offset: 7, line: 5, column: 6 },
              },
            },
          ],
        },
      }));
      const error = await executeContractEmitWithMock(
        emitOptions(mockConfigWithContract({ source, output: './src/prisma/contract.json' })),
      ).then(
        () => expect.unreachable('contract emit succeeded'),
        (thrown: unknown) => thrown,
      );
      expect(error).toHaveProperty('diagnostics', [
        expect.objectContaining({
          summary:
            'prisma/schema.prisma:5:3 PSL_UNSUPPORTED_FIELD_TYPE: Field "P6.big" has type "BigInt"',
          where: { path: 'prisma/schema.prisma', line: 5 },
        }),
      ]);
    });

    it('keeps the raw diagnostics, their issues, and the provider meta in meta', async () => {
      expect(await emitFailure()).toHaveProperty('meta', {
        diagnostics: sourceDiagnostics,
        issues: [
          {
            kind: 'PSL.FIXTURE_VIEW_UNSUPPORTED',
            message:
              'View "ActiveUsers" is not supported; Prisma 8 has no views. (prisma/schema.prisma:9:1)',
          },
          { kind: 'PSL.FIXTURE_SCHEMA_READ_FAILED', message: 'ENOENT (prisma/schema)' },
          { kind: 'PSL_PARSE_ERROR', message: 'Unexpected token (prisma/models.prisma)' },
        ],
        providerMeta: { schemaPath: 'prisma/schema.prisma' },
      });
    });
  });

  describe('a source that reports a warning', () => {
    const warning = {
      code: 'PSL_DEPRECATED_SCALAR_NAME',
      message: 'Scalar type "Int" is deprecated and will be removed; use "Int32".',
      sourceId: 'prisma/schema.prisma',
      severity: 'warning' as const,
    };

    async function emitWith(load: (context: { reportWarning?: (d: unknown) => void }) => unknown) {
      const outputJsonPath = join(tmpDir, 'src/prisma/contract.json');
      const config = createSuccessfulConfig(outputJsonPath);
      mockedEmit.mockResolvedValueOnce(createEmitResult('same'));
      const result = await executeContractEmitWithMock(
        emitOptions(
          {
            ...config,
            contract: {
              ...config.contract,
              source: { load: async (context: never) => load(context) },
            },
          } as unknown as PrismaConfig,
          join(tmpDir, 'prisma.config.ts'),
        ),
      );
      return { result, json: await readFile(outputJsonPath, 'utf-8') };
    }

    it('emits the same contract as a source that reports none, and returns the warning', async () => {
      const withWarning = await emitWith((context) => {
        context.reportWarning?.(warning);
        return { ok: true, value: createMockContract() };
      });
      const withoutWarning = await emitWith(() => ({ ok: true, value: createMockContract() }));

      expect(withWarning.json).toBe(withoutWarning.json);
      expect(withWarning.result.sourceWarnings).toEqual([warning]);
      expect(withoutWarning.result).not.toHaveProperty('sourceWarnings');
    });

    it.each([
      {
        label: 'returns diagnostics',
        failWith: () => ({
          ok: false,
          failure: {
            summary: 'Source interpretation failed',
            diagnostics: [
              {
                code: 'PSL_PARSE_ERROR',
                message: 'Unexpected token',
                sourceId: 'prisma/schema.prisma',
              },
            ],
          },
        }),
        code: 'CONTRACT.SOURCE_LOAD_FAILED',
        firstFinding: { severity: 'error', code: 'CONTRACT.SOURCE_DIAGNOSTIC' },
      },
      {
        label: 'throws a structured error',
        failWith: () => {
          throw new CliStructuredError('CONTRACT.DEFAULT_INVALID', 'Default refused', {
            diagnostics: [
              {
                code: 'CONTRACT.DEFAULT_INVALID',
                severity: 'error',
                summary: 'Default refused',
                nextActions: [],
              },
            ],
          });
        },
        code: 'CONTRACT.DEFAULT_INVALID',
        firstFinding: { severity: 'error', code: 'CONTRACT.DEFAULT_INVALID' },
      },
    ])(
      'keeps the warning when the source then $label',
      async ({ failWith, code, firstFinding }) => {
        const source = {
          load: async (context: { reportWarning?: (d: unknown) => void }) => {
            context.reportWarning?.(warning);
            return failWith();
          },
        };
        const error = await executeContractEmitWithMock(
          emitOptions(mockConfigWithContract({ source, output: './src/prisma/contract.json' })),
        ).then(
          () => expect.unreachable('contract emit succeeded'),
          (thrown: unknown) => thrown,
        );

        expect(error).toMatchObject({
          code,
          diagnostics: [
            expect.objectContaining(firstFinding),
            {
              code: 'CONTRACT.SOURCE_DIAGNOSTIC',
              severity: 'warn',
              summary:
                'prisma/schema.prisma PSL_DEPRECATED_SCALAR_NAME: Scalar type "Int" is deprecated and will be removed; use "Int32".',
              nextActions: [],
              where: { path: 'prisma/schema.prisma' },
              meta: { code: 'PSL_DEPRECATED_SCALAR_NAME' },
            },
          ],
        });
      },
    );
  });

  it('passes deserializeContract output to emit, not the pre-hydration envelope', async () => {
    const outputJsonPath = join(tmpDir, 'src/prisma/contract.json');
    const plainEnvelope = createMockContract();
    const hydratedContract = {
      ...plainEnvelope,
      storageHydrated: true,
    } as unknown as Contract;
    const deserializeContract = vi.fn(() => hydratedContract);
    const config = createSuccessfulConfig(outputJsonPath);
    const familyWithHydration = {
      ...config.family,
      create: () => ({ deserializeContract }),
    };
    mockedEmit.mockResolvedValueOnce(createEmitResult('hydrated'));

    await executeContractEmitWithMock(
      emitOptions(
        { ...config, family: familyWithHydration as unknown as typeof config.family },
        join(tmpDir, 'prisma.config.ts'),
      ),
    );

    expect(deserializeContract).toHaveBeenCalledOnce();
    expect(mockedEmit).toHaveBeenCalledOnce();
    const emitContract = mockedEmit.mock.calls[0]?.[0];
    expect(emitContract).toBe(hydratedContract);
    expect(emitContract).not.toBe(plainEnvelope);
  });

  it('threads the target supportsNamespaces declaration into emit', async () => {
    const outputJsonPath = join(tmpDir, 'generated/contract.json');
    const config = createSuccessfulConfig(outputJsonPath);
    mockedEmit.mockResolvedValueOnce(createEmitResult('namespaces'));

    await executeContractEmitWithMock(
      emitOptions(
        { ...config, target: { ...config.target, supportsNamespaces: false } },
        join(tmpDir, 'prisma.config.ts'),
      ),
    );

    expect(mockedEmit.mock.calls.at(-1)?.[3]?.supportsNamespaces).toBe(false);
  });

  it('writes each composed pack space under the migrations directory', async () => {
    const config = createSuccessfulConfig(join(tmpDir, 'src/contract.json'));
    const packHash = 'a'.repeat(64);
    const pack = {
      kind: 'extension',
      id: 'testpack',
      version: '0.0.1',
      familyId: 'test-family',
      targetId: 'test-target',
      contractSpace: {
        contractJson: { formatVersion: 1, storage: { storageHash: packHash } },
        headRef: { hash: packHash, invariants: [] },
        migrations: [
          {
            dirName: '20260101T0000_create_testpack',
            metadata: {
              from: null,
              to: packHash,
              migrationHash: 'mh',
              providedInvariants: [],
              createdAt: '2026-01-01T00:00:00.000Z',
            },
            ops: [],
          },
        ],
      },
    };
    mockedEmit.mockResolvedValueOnce(createEmitResult('pack'));

    const result = await executeContractEmitWithMock(
      emitOptions({ ...config, extensions: [pack] } as unknown as typeof config),
    );

    const spaceDir = join(tmpDir, 'migrations', 'testpack');
    expect(result.pinnedFiles).toEqual([
      { spaceId: 'testpack', path: contractSnapshotDir(join(tmpDir, 'migrations'), packHash) },
      { spaceId: 'testpack', path: join(spaceDir, 'refs', 'head.json') },
      { spaceId: 'testpack', path: join(spaceDir, '20260101T0000_create_testpack') },
    ]);
    expect(JSON.parse(await readFile(join(spaceDir, 'refs', 'head.json'), 'utf-8'))).toEqual({
      formatVersion: 1,
      hash: packHash,
      invariants: [],
    });
    expect(
      JSON.parse(
        await readFile(join(spaceDir, '20260101T0000_create_testpack', 'migration.json'), 'utf-8'),
      ),
    ).toMatchObject({ from: null, to: packHash });
  });

  it('publishes no contract when writing a pack space fails', async () => {
    const config = createSuccessfulConfig(join(tmpDir, 'src/contract.json'));
    const pack = {
      kind: 'extension',
      id: 'testpack',
      version: '0.0.1',
      familyId: 'test-family',
      targetId: 'test-target',
      contractSpace: {
        contractJson: { formatVersion: 1, storage: { storageHash: 'b'.repeat(64) } },
        headRef: { hash: 'a'.repeat(64), invariants: [] },
        migrations: [],
      },
    };
    mockedEmit.mockResolvedValueOnce(createEmitResult('broken-pack'));

    await expect(
      executeContractEmitWithMock(
        emitOptions({ ...config, extensions: [pack] } as unknown as typeof config),
      ),
    ).rejects.toThrow();
    expect(existsSync(join(tmpDir, 'src/contract.json'))).toBe(false);
  });

  it('writes no pack space and no contract once cancelled during emit', async () => {
    const config = createSuccessfulConfig(join(tmpDir, 'src/contract.json'));
    const pack = {
      kind: 'extension',
      id: 'testpack',
      version: '0.0.1',
      familyId: 'test-family',
      targetId: 'test-target',
      contractSpace: {
        contractJson: { formatVersion: 1, storage: { storageHash: 'a'.repeat(64) } },
        headRef: { hash: 'a'.repeat(64), invariants: [] },
        migrations: [],
      },
    };
    const controller = new AbortController();
    mockedEmit.mockImplementationOnce(async () => {
      queueMicrotask(() => controller.abort());
      return createEmitResult('cancelled');
    });

    await expect(
      executeContractEmitWithMock({
        ...emitOptions({ ...config, extensions: [pack] } as unknown as typeof config),
        signal: controller.signal,
      }),
    ).rejects.toSatisfy((error: unknown) => error instanceof Error && error.name === 'AbortError');
    expect(existsSync(join(tmpDir, 'migrations'))).toBe(false);
    expect(existsSync(join(tmpDir, 'src/contract.json'))).toBe(false);
  });

  it('writes no pack space when the contract goes to an output path of its own', async () => {
    const config = createSuccessfulConfig(join(tmpDir, 'src/contract.json'));
    const pack = {
      kind: 'extension',
      id: 'testpack',
      version: '0.0.1',
      familyId: 'test-family',
      targetId: 'test-target',
      contractSpace: {
        contractJson: { formatVersion: 1, storage: { storageHash: 'a'.repeat(64) } },
        headRef: { hash: 'a'.repeat(64), invariants: [] },
        migrations: [],
      },
    };
    mockedEmit.mockResolvedValueOnce(createEmitResult('elsewhere'));

    const result = await executeContractEmitWithMock({
      ...emitOptions({ ...config, extensions: [pack] } as unknown as typeof config),
      outputPath: join(tmpDir, 'elsewhere'),
    });

    expect(existsSync(join(tmpDir, 'migrations'))).toBe(false);
    expect(result.pinnedFiles).toEqual([]);
  });

  describe('the module the emitted contract types import from', () => {
    it("is the config's contract.typesModule", async () => {
      const outputJsonPath = join(tmpDir, 'generated/contract.json');
      mockedEmit.mockResolvedValueOnce(createEmitResult('types-module'));

      await executeContractEmitWithMock(emitOptions(createSuccessfulConfig(outputJsonPath)));

      expect(mockedEmit.mock.calls.at(-1)?.[3]?.typesModule).toBe(TYPES_MODULE);
    });

    it('warns when its package is not installed where the file is written', async () => {
      const outputJsonPath = join(tmpDir, 'generated/contract.json');
      mockedEmit.mockResolvedValueOnce(createEmitResult('unresolved'));

      const result = await executeContractEmitWithMock(
        emitOptions(createSuccessfulConfig(outputJsonPath)),
      );

      expect(result.validationWarning).toContain('  - @acme/orm-db\n');
    });

    it('refuses a config that names none, before anything is written', async () => {
      const outputJsonPath = join(tmpDir, 'generated/contract.json');
      const config = createSuccessfulConfig(outputJsonPath);
      const { typesModule: _omitted, ...contract } = config.contract ?? {};

      await expect(
        executeContractEmitWithMock(
          emitOptions({ ...config, contract } as unknown as PrismaConfig),
        ),
      ).rejects.toMatchObject({
        code: 'CONFIG.CONTRACT_TYPES_MODULE_MISSING',
        why: expect.stringContaining('Config.contract.typesModule is not set'),
      });
      expect(mockedEmit).not.toHaveBeenCalled();
      expect(existsSync(join(tmpDir, 'generated'))).toBe(false);
    });
  });

  it('serializes overlapping emits per output path so the last submission wins on disk', async () => {
    const outputJsonPath = join(tmpDir, 'src/prisma/contract.json');
    const outputDtsPath = join(tmpDir, 'src/prisma/contract.d.ts');
    const firstEmit = Promise.withResolvers<EmitResult>();
    const firstEntered = Promise.withResolvers<void>();

    mockedEmit
      .mockImplementationOnce(() => {
        firstEntered.resolve();
        return firstEmit.promise;
      })
      .mockResolvedValueOnce(createEmitResult('newer'));

    try {
      const options = emitOptions(
        createSuccessfulConfig(outputJsonPath),
        join(tmpDir, 'prisma.config.ts'),
      );
      const first = executeContractEmitWithMock(options);
      await firstEntered.promise;
      const second = executeContractEmitWithMock(options);

      // Second is queued behind first — emit() must not be called for second yet.
      expect(mockedEmit).toHaveBeenCalledTimes(1);

      firstEmit.resolve(createEmitResult('older'));
      await Promise.all([first, second]);

      expect(mockedEmit).toHaveBeenCalledTimes(2);

      // Last submission wins on disk.
      expect(await readFile(outputJsonPath, 'utf-8')).toBe(JSON.stringify({ generation: 'newer' }));
      expect(await readFile(outputDtsPath, 'utf-8')).toBe("export type Generation = 'newer';\n");
    } finally {
      disposeEmitQueue(outputJsonPath);
    }
  });
});
