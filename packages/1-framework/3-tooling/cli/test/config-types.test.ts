import type { PrismaConfig } from '@internal/config/config-types';
import { defineConfig } from '@internal/config/config-types';
import type { Contract } from '@internal/contract/types';
import { ok } from '@internal/utils/result';
import { describe, expect, it } from 'vitest';

describe('defineConfig', () => {
  const createSourceProvider = (inputs: readonly string[] | undefined = undefined) => ({
    format: 'typescript' as const,
    ...(!inputs ? {} : { inputs }),
    load: async () => ok({ targetFamily: 'sql' } as Contract),
  });

  const mockHook = {
    id: 'sql',
    generateStorageType: () => '{}',
    generateModelStorageType: () => '{}',
    getFamilyImports: () => [],
    getFamilyTypeAliases: () => '',
    getTypeMapsExpression: () => 'never',
    getContractWrapper: (base: string, tm: string) =>
      `export type Contract = ${base} & { typeMaps: ${tm} };`,
  };

  const baseConfig: PrismaConfig = {
    family: {
      kind: 'family',
      id: 'sql',
      familyId: 'sql',
      version: '0.0.1',
      emission: mockHook,
      create: () => ({
        familyId: 'sql',
        signatureLocation: 'prisma.signatures',
        databaseConfigLocation: 'the table prisma.config',
        readDatabaseConfig: async () => ({ policies: undefined }),
        deserializeContract: (contract: unknown) => contract as Contract,
        storageNameOf: (operation) => operation.id,
        accessChangesOf: () => [],
        verify: async () => ({
          ok: true,
          summary: 'test',
          contract: { storageHash: 'test' },
          target: { expected: 'postgres' },
          timings: { total: 0 },
        }),
        verifySchema: () => ({
          ok: true,
          summary: 'test',
          contract: { storageHash: 'test' },
          target: { expected: 'postgres' },
          schema: {
            issues: [],
          },
          timings: { total: 0 },
        }),
        signSpaces: async () => ({ outcomes: [], removedSignatures: [] }),
        readSignature: async () => null,
        readAllSignatures: async () => new Map(),
        readLedger: async () => [],
        introspect: async () => ({ tables: {}, extensions: [] }),
      }),
    },
    target: {
      kind: 'target',
      familyId: 'sql',
      targetId: 'postgres',
      defaultNamespaceId: 'public',
      id: 'postgres',
      version: '0.0.1',
      contractSerializer: {
        deserializeContract: (json) => json as never,
        serializeContract: (contract) => contract as never,
        normalizeStorage: (storage) => storage,
      },
      create: () => ({ familyId: 'sql', targetId: 'postgres' }),
    },
    adapter: {
      kind: 'adapter',
      familyId: 'sql',
      targetId: 'postgres',
      id: 'postgres',
      version: '0.0.1',
      create: () => ({ familyId: 'sql', targetId: 'postgres' }),
    },
    driver: {
      kind: 'driver',
      familyId: 'sql',
      targetId: 'postgres',
      id: 'postgres',
      version: '0.0.1',
      create: async () => ({
        familyId: 'sql',
        targetId: 'postgres',
        query: async () => ({ rows: [] }),
        close: async () => {},
      }),
    },
    extensions: [],
  };

  it('preserves omitted contract inputs', () => {
    const config: PrismaConfig = {
      ...baseConfig,
      contract: {
        source: createSourceProvider(),
      },
    };

    const result = defineConfig(config);
    expect(result.contract?.source.inputs).toBeUndefined();
  });

  it('validates contract source accepts provider objects', () => {
    const sourceProvider = createSourceProvider();
    const config: PrismaConfig = {
      ...baseConfig,
      contract: {
        source: sourceProvider,
      },
    };

    const result = defineConfig(config);
    expect(result.contract?.source).toBe(sourceProvider);
  });
});
