import mysqlAdapter, {
  createMysqlControlAdapter,
  readMysqlCatalog,
} from '@internal/adapter-mysql/control';
import type { PrismaConfig } from '@internal/config/config-types';
import { createMysqlControlDriverDescriptor } from '@internal/driver-mysql/control';
import sql, { type SqlControlAdapterDescriptor } from '@internal/family-sql/control';
import type { TargetPackRef } from '@internal/framework-components/components';
import { createMysqlControlTargetDescriptor } from '@internal/target-mysql/control';
import mysqlPackRef from '@internal/target-mysql/pack';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { createMysqlDefineConfig } from '../../src/config/define-config';
import { mysql8_4, mysqlDriver } from '../../src/contract/contract-capabilities';

const mariadbMeta = { ...mysqlPackRef, targetId: 'mariadb', id: 'mariadb' } as const;

const { contractStore: _mysqlDeclaresNoContractStore, ...mysqlAdapterFields } = mysqlAdapter;

const mariadbComponents = {
  family: sql,
  pack: mariadbMeta satisfies TargetPackRef<'sql', 'mariadb'>,
  target: createMysqlControlTargetDescriptor({
    descriptorMeta: mariadbMeta,
  }),
  adapter: {
    ...mysqlAdapterFields,
    targetId: 'mariadb',
    id: 'mariadb',
    create: (stack) => createMysqlControlAdapter(stack, { readCatalog: readMysqlCatalog }),
  } satisfies SqlControlAdapterDescriptor<'mariadb'>,
  driver: createMysqlControlDriverDescriptor({
    target: { targetId: 'mariadb', displayName: 'MariaDB' },
    checkViolationErrors: [4025],
  }),
  typesModule: '@acme/mariadb/contract-types',
  migrationModule: '#migration-helpers',
  contractBuilderModule: '@prisma/orm-mariadb/contract-builder',
  configModule: '@prisma/orm-mariadb/config',
  capabilityLists: { newestVersion: 'mariadb10_11', driver: 'mariadbDriver' },
  capabilityMixins: [
    { name: 'mariadb10_11', keys: mysql8_4, description: 'MariaDB 10.11' },
    { name: 'mariadbDriver', keys: mysqlDriver, description: 'The MariaDB driver' },
  ],
};

describe('createMysqlDefineConfig', () => {
  it.each([
    ['the newest version', 'mariadb10_11', mariadbComponents.capabilityMixins.slice(1)],
    ['the driver', 'mariadbDriver', mariadbComponents.capabilityMixins.slice(0, 1)],
  ])(
    "refuses components that supply no mixin for %s's list, which a refusal or warning would tell an author to include",
    (_, list, capabilityMixins) => {
      expect(() => createMysqlDefineConfig({ ...mariadbComponents, capabilityMixins })).toThrow(
        `The target "mariadb" names lists it supplies no mixin for, which its refusals and warnings would tell an author to include: ${list}`,
      );
    },
  );

  it('builds the defineConfig of a target that extends MySQL from its components', () => {
    const config = createMysqlDefineConfig(mariadbComponents)({
      contract: {
        path: './prisma/contract.prisma',
        requiredCapabilities: [...mysql8_4, ...mysqlDriver],
      },
      db: { connection: 'mysql://root@localhost:3306/app', ledgerContracts: false },
    });
    expectTypeOf(config).toEqualTypeOf<PrismaConfig<'sql', 'mariadb'>>();
    expect({
      family: config.family,
      target: config.target,
      adapter: config.adapter,
      driver: config.driver,
      output: config.contract?.output,
      inputs: config.contract?.source.inputs,
      typesModule: config.contract?.typesModule,
      migrations: config.migrations,
      db: config.db,
    }).toEqual({
      family: sql,
      target: mariadbComponents.target,
      adapter: mariadbComponents.adapter,
      driver: mariadbComponents.driver,
      output: './prisma/contract.json',
      inputs: ['./prisma/contract.prisma'],
      typesModule: '@acme/mariadb/contract-types',
      migrations: { module: '#migration-helpers' },
      db: { connection: 'mysql://root@localhost:3306/app', ledgerContracts: false },
    });
  });

  it.each([
    ['a glob', './prisma/**', './prisma/contract.json'],
    ['a folder', './prisma', './prisma.json'],
  ])('builds %s contract path through the Prisma schema provider', (_kind, contract, output) => {
    const config = createMysqlDefineConfig(mariadbComponents)({
      contract: { path: contract, requiredCapabilities: [...mysql8_4, ...mysqlDriver] },
    });
    expect({ output: config.contract?.output, inputs: config.contract?.source.inputs }).toEqual({
      output,
      inputs: [contract],
    });
  });

  it('reads a TypeScript contract with the TypeScript provider', () => {
    const config = createMysqlDefineConfig(mariadbComponents)({
      contract: './prisma/contract.ts',
      output: 'generated',
    });
    expect({
      format: config.contract?.source.format,
      output: config.contract?.output,
      inputs: config.contract?.source.inputs,
    }).toEqual({
      format: 'typescript',
      output: 'generated/contract.json',
      inputs: ['./prisma/contract.ts'],
    });
  });

  it.each(['./prisma/contract.mts', './prisma/contract.cts', './prisma/contract.tsx'])(
    'refuses the TypeScript contract %s, which is not a .ts file',
    (contract) => {
      expect(() =>
        createMysqlDefineConfig(mariadbComponents)({
          contract: { path: contract, requiredCapabilities: [...mysql8_4, ...mysqlDriver] },
        }),
      ).toThrow(
        expect.objectContaining({
          name: 'StructuredError',
          code: 'CONFIG.VALIDATION_FAILED',
          message: `The config for target "mariadb" cannot read the contract "${contract}".`,
          why: 'A TypeScript contract must be a .ts file.',
          fix: 'Rename the contract to a .ts file, or point `contract` at a Prisma schema: a .prisma file or a glob.',
          meta: { contract },
        }),
      );
    },
  );
});
