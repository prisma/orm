import mariadbAdapter from '@internal/adapter-mariadb/control';
import mariadbDriver from '@internal/driver-mariadb/control';
import sql from '@internal/family-sql/control';
import mariadb from '@internal/target-mariadb/control';
import { restateTypeDeclarations } from '@internal/target-package-config/type-declarations';
import { describe, expect, it } from 'vitest';
import { defineConfig } from '../src/config/define-config';
import {
  mariadb10_11,
  mariadbDriver as mariadbDriverCapabilities,
} from '../src/contract/contract-capabilities';
import { emitFixture } from './emit';

describe('defineConfig for MariaDB', () => {
  it('wires the MariaDB target, adapter and driver', () => {
    const config = defineConfig({
      contract: {
        path: './prisma/contract.prisma',
        requiredCapabilities: [...mariadb10_11, ...mariadbDriverCapabilities],
      },
      db: { connection: 'mysql://root@localhost:3306/app' },
      migrations: { dir: './migrations' },
    });
    expect({
      family: config.family,
      target: config.target,
      adapter: config.adapter,
      driver: config.driver,
      extensions: config.extensions,
      output: config.contract?.output,
      inputs: config.contract?.source.inputs,
      db: config.db,
      migrations: config.migrations,
    }).toEqual({
      family: sql,
      target: restateTypeDeclarations(mariadb, '@internal/mariadb/contract-types'),
      adapter: restateTypeDeclarations(mariadbAdapter, '@internal/mariadb/contract-types'),
      driver: mariadbDriver,
      extensions: [],
      output: './prisma/contract.json',
      inputs: ['./prisma/contract.prisma'],
      db: { connection: 'mysql://root@localhost:3306/app' },
      migrations: { dir: './migrations', module: '@internal/mariadb/migration' },
    });
  });

  it.each([
    ['a glob', './prisma/**', './prisma/contract.json'],
    ['a folder', './prisma', './prisma.json'],
  ])('builds %s contract path through the Prisma schema provider', (_kind, contract, output) => {
    const config = defineConfig({
      contract: {
        path: contract,
        requiredCapabilities: [...mariadb10_11, ...mariadbDriverCapabilities],
      },
    });
    expect({ output: config.contract?.output, inputs: config.contract?.source.inputs }).toEqual({
      output,
      inputs: [contract],
    });
  });

  it('reads a TypeScript contract with the TypeScript provider', () => {
    const config = defineConfig({ contract: './prisma/contract.ts', output: 'generated' });
    expect({ output: config.contract?.output, inputs: config.contract?.source.inputs }).toEqual({
      output: 'generated/contract.json',
      inputs: ['./prisma/contract.ts'],
    });
  });

  it.each(['./prisma/contract.mts', './prisma/contract.cts', './prisma/contract.tsx'])(
    'refuses the TypeScript contract %s, which is not a .ts file',
    (contract) => {
      expect(() =>
        defineConfig({
          contract: {
            path: contract,
            requiredCapabilities: [...mariadb10_11, ...mariadbDriverCapabilities],
          },
        }),
      ).toThrow(
        expect.objectContaining({
          name: 'StructuredError',
          code: 'CONFIG.VALIDATION_FAILED',
          message: `The config for target "mariadb" cannot read the contract "${contract}".`,
          why: 'A TypeScript contract must be a .ts file.',
          nextActions: [
            {
              kind: 'user-choice',
              label:
                'Rename the contract to a .ts file, or point `contract` at a Prisma schema: a .prisma file or a glob.',
            },
          ],
          meta: { contract },
        }),
      );
    },
  );

  it('emits a PSL contract for target mariadb, with no returning or one-query include capability and typed by its contract-types module', async () => {
    const { contract, contractDts } = await emitFixture('example');
    expect({
      target: contract.target,
      capabilities: contract.requiredCapabilities,
      codecTypes:
        /^import type \{[^}]*\bCodecTypes as MariadbTypes\b[^}]*\} from '@internal\/mariadb\/contract-types';$/m.test(
          contractDts,
        ),
    }).toEqual({
      target: 'mariadb',
      capabilities: [
        'conn.interactiveTransactions',
        'db.defaultInInsert',
        'db.jsonAgg',
        'db.rightJoin',
      ],
      codecTypes: true,
    });
  });
});

describe('the modules generated files import from', () => {
  it('names its own contract-types and migration modules', () => {
    const config = defineConfig({
      contract: {
        path: './prisma/contract.prisma',
        requiredCapabilities: [...mariadb10_11, ...mariadbDriverCapabilities],
      },
    });

    expect([config.contract?.typesModule, config.migrations]).toEqual([
      '@internal/mariadb/contract-types',
      { module: '@internal/mariadb/migration' },
    ]);
  });
});
