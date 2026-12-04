import type {
  ControlAdapterDescriptor,
  ControlDriverDescriptor,
  ControlDriverInstance,
  ControlExtensionDescriptor,
  ControlFamilyDescriptor,
  ControlFamilyInstance,
  ControlTargetDescriptor,
} from '@internal/framework-components/control';
import { ok } from '@internal/utils/result';
import type { FutureCase } from '@internal/utils/types';
import { expectTypeOf, test } from 'vitest';
import { defineConfig, type PrismaConfig } from '../src/config-types';
import type {
  ContractSourceContext,
  ContractSourceDiagnostic,
  ContractSourceFormat,
  ContractSourceProvider,
  ContractSourceProviderBase,
  PslContractSourceProvider,
  TypeScriptContractSourceProvider,
} from '../src/contract-source-types';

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

const sqlFamilyDescriptor: ControlFamilyDescriptor<'sql'> = {
  kind: 'family',
  version: '1',
  id: 'sql',
  familyId: 'sql',
  emission: mockHook,
  create: (_stack) =>
    ({
      familyId: 'sql',
    }) as unknown as ControlFamilyInstance<'sql', unknown>,
};

const postgresTargetDescriptor: ControlTargetDescriptor<'sql', 'postgres'> = {
  kind: 'target',
  version: '1',
  id: 'postgres',
  familyId: 'sql',
  targetId: 'postgres',
  defaultNamespaceId: 'public',
  contractSerializer: {
    deserializeContract: (json) => json as never,
    serializeContract: (contract) => contract as never,
    normalizeStorage: (storage) => storage,
  },
  create: () => ({
    familyId: 'sql',
    targetId: 'postgres',
  }),
};

const postgresAdapterDescriptor: ControlAdapterDescriptor<'sql', 'postgres'> = {
  kind: 'adapter',
  version: '1',
  id: 'postgres',
  familyId: 'sql',
  targetId: 'postgres',
  create: () => ({
    familyId: 'sql',
    targetId: 'postgres',
  }),
};

const postgresDriverDescriptor: ControlDriverDescriptor<'sql', 'postgres'> = {
  kind: 'driver',
  version: '1',
  id: 'postgres',
  familyId: 'sql',
  targetId: 'postgres',
  create: async () =>
    ({
      familyId: 'sql',
      targetId: 'postgres',
      query: async () => ({ rows: [] }),
      close: async () => {},
    }) as ControlDriverInstance<'sql', 'postgres'>,
};

const postgresExtensionDescriptor: ControlExtensionDescriptor<'sql', 'postgres'> = {
  kind: 'extension',
  version: '1',
  id: 'pgvector',
  familyId: 'sql',
  targetId: 'postgres',
  create: () => ({
    familyId: 'sql',
    targetId: 'postgres',
  }),
};

test('accepts compatible control descriptors', () => {
  const config: PrismaConfig<'sql', 'postgres'> = {
    family: sqlFamilyDescriptor,
    target: postgresTargetDescriptor,
    adapter: postgresAdapterDescriptor,
    driver: postgresDriverDescriptor,
    extensions: [postgresExtensionDescriptor],
  };

  const result = defineConfig(config);
  expectTypeOf(result).toExtend<PrismaConfig<'sql', 'postgres'>>();
});

test('accepts contract source providers with declared inputs', () => {
  const config: PrismaConfig<'sql', 'postgres'> = {
    family: sqlFamilyDescriptor,
    target: postgresTargetDescriptor,
    adapter: postgresAdapterDescriptor,
    contract: {
      source: {
        format: 'psl',
        inputs: ['./schema.prisma'],
        load: async (_context) => ok({} as never),
      },
    },
  };

  const result = defineConfig(config);
  expectTypeOf(result.contract!.source.format).toEqualTypeOf<'psl' | 'typescript' | FutureCase>();
  expectTypeOf(result.contract!.source.inputs).toEqualTypeOf<readonly string[] | undefined>();
  expectTypeOf(result.contract!.source.load).toEqualTypeOf<ContractSourceProvider['load']>();
});

test('a later release may add a contract source format, so a switch over one needs a default branch', () => {
  expectTypeOf<ContractSourceFormat>().toEqualTypeOf<'psl' | 'typescript' | (string & {})>();
});

test('source diagnostics require a filename but not a span', () => {
  const diagnostic: ContractSourceDiagnostic = {
    code: 'PSL_PARSE_ERROR',
    message: 'Unexpected token',
    sourceId: 'schema.prisma',
  };
  expectTypeOf(diagnostic.sourceId).toEqualTypeOf<string>();

  // @ts-expect-error every source diagnostic requires a filename
  const missingFilename: ContractSourceDiagnostic = {
    code: 'PSL_PARSE_ERROR',
    message: 'Unexpected token',
  };
  void missingFilename;
});

test('a contract source is PSL or TypeScript, or a format a later release may add', () => {
  type LaterSource = Exclude<
    ContractSourceProvider,
    PslContractSourceProvider | TypeScriptContractSourceProvider
  >;
  expectTypeOf<LaterSource>().toEqualTypeOf<{
    readonly inputs?: readonly string[];
    readonly load: ContractSourceProviderBase['load'];
    readonly format: FutureCase;
  }>();
  expectTypeOf<ContractSourceProvider>().toEqualTypeOf<
    PslContractSourceProvider | TypeScriptContractSourceProvider | LaterSource
  >();
  expectTypeOf<PslContractSourceProvider['format']>().toEqualTypeOf<'psl'>();
  expectTypeOf<TypeScriptContractSourceProvider['format']>().toEqualTypeOf<'typescript'>();
  // @ts-expect-error every contract source states its format
  const untagged: ContractSourceProvider = { inputs: [], load: async () => ok({} as never) };
  void untagged;
  // @ts-expect-error a source format the framework does not have
  const other: ContractSourceProvider = { format: 'other', inputs: [], load: async () => ok({}) };
  void other;
});

test('rejects an invalid newline literal in the formatter section', () => {
  const config: PrismaConfig<'sql', 'postgres'> = {
    family: sqlFamilyDescriptor,
    target: postgresTargetDescriptor,
    adapter: postgresAdapterDescriptor,
    // @ts-expect-error newline must be 'LF' | 'CRLF', not a lowercase variant
    formatter: { newline: 'crlf' },
  };

  void config;
});

test('rejects mismatched target in target descriptor', () => {
  const mysqlTargetDescriptor: ControlTargetDescriptor<'sql', 'mysql'> = {
    kind: 'target',
    version: '1',
    id: 'mysql',
    familyId: 'sql',
    targetId: 'mysql',
    defaultNamespaceId: 'public',
    contractSerializer: {
      deserializeContract: (json) => json as never,
      serializeContract: (contract) => contract as never,
      normalizeStorage: (storage) => storage,
    },
    create: () => ({
      familyId: 'sql',
      targetId: 'mysql',
    }),
  };

  const config: PrismaConfig<'sql', 'postgres'> = {
    family: sqlFamilyDescriptor,
    // @ts-expect-error targetId mismatch
    target: mysqlTargetDescriptor,
    adapter: postgresAdapterDescriptor,
  };

  void config;
});

test('rejects mismatched target in adapter descriptor', () => {
  const mysqlAdapterDescriptor: ControlAdapterDescriptor<'sql', 'mysql'> = {
    kind: 'adapter',
    version: '1',
    id: 'mysql',
    familyId: 'sql',
    targetId: 'mysql',
    create: () => ({
      familyId: 'sql',
      targetId: 'mysql',
    }),
  };

  const config: PrismaConfig<'sql', 'postgres'> = {
    family: sqlFamilyDescriptor,
    target: postgresTargetDescriptor,
    // @ts-expect-error targetId mismatch
    adapter: mysqlAdapterDescriptor,
  };

  void config;
});

test('a contract source context offers no capabilities', () => {
  expectTypeOf<'capabilities'>().not.toExtend<keyof ContractSourceContext>();
});
