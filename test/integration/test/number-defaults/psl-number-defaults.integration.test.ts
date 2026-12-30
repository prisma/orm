import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import postgresAdapter from '@internal/adapter-postgres/control';
import sqliteAdapter from '@internal/adapter-sqlite/control';
import type { Contract } from '@internal/contract/types';
import postgresDriver from '@internal/driver-postgres/control';
import sql from '@internal/family-sql/control';
import { INIT_ADDITIVE_POLICY } from '@internal/family-sql/test';
import { APP_SPACE_ID, createControlStack } from '@internal/framework-components/control';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';
import type { SqlStorage } from '@internal/sql-contract/types';
import { prismaContract } from '@internal/sql-contract-psl/provider';
import { sqlite3_38, sqliteDriver } from '@internal/sqlite/contract-builder';
import postgres from '@internal/target-postgres/control';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import sqlite from '@internal/target-sqlite/control';
import sqlitePackRef from '@internal/target-sqlite/pack';
import { sqliteCreateNamespace } from '@internal/target-sqlite/types';
import { timeouts, withDevDatabase } from '@repo/test-utils';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { runSchemaVerify } from '../family.schema-verify.helpers';
import { createPrismaTables } from '../postgres-bootstrap';
import {
  authorSqlContractFromPsl,
  findStorageColumn,
  postgresFrameworkComponents,
} from '../scalar-lists/psl-list-authoring';

const schema = `types {
  Money = NumericString(65, 30)
  Price = NumericString(10, 2)
}

model NumberDefault {
  id                  Int      @id
  long                Money    @default(12345678901234567890.123456789)
  tiny                Money    @default(0.000000000000000001)
  negative            Money    @default(-1.25)
  whole               Money    @default(10)
  scaledTrailingZeros Price    @default(1.50)
  bareTrailingZeros   Decimal(as: string)  @default(1.50)
  bareLong            Decimal(as: string)  @default(12345678901234567890.123456789)
  negativeZero        Decimal(as: string)  @default(-0)
  leadingZeros        Decimal(as: string)  @default(007)
  leadingZeroFraction Decimal(as: string)  @default(00.10)
  big                 BigInt   @default(9007199254740993)
  smallestBig         BigInt   @default(-9223372036854775808)
  safeBig             BigInt   @default(42)
  decimals            Money[]  @default([12345678901234567890.123456789, -0.000000000000000001, 1.50])
  bareDecimals        Decimal(as: string)[] @default([1.50, -0, 007])
  bigs                BigInt[] @default([9007199254740993, -1])
  count               Int      @default(-5)
  ratio               Float    @default(1.5)
}`;

const controlStack = createControlStack({
  family: sql,
  target: postgres,
  adapter: postgresAdapter,
  driver: postgresDriver,
  extensions: [],
});

const sqliteStack = createControlStack({ family: sql, target: sqlite, adapter: sqliteAdapter });

async function authorSqliteContractFromPsl(pslSchema: string) {
  const schemaPath = join(mkdtempSync(join(tmpdir(), 'psl-number-defaults-')), 'schema.prisma');
  writeFileSync(schemaPath, `// use prisma-8\n\n${pslSchema}`, 'utf-8');
  return prismaContract(schemaPath, {
    target: sqlitePackRef,
    createNamespace: sqliteCreateNamespace,
    requiredCapabilities: [...sqlite3_38, ...sqliteDriver],
  }).source.load({
    composedExtensions: [],
    defaultNamespaceId: sqliteStack.target.defaultNamespaceId,
    composedExtensionContracts: new Map(),
    authoringContributions: sqliteStack.authoringContributions,
    codecLookup: sqliteStack.codecLookup,
    dataTypes: sqliteStack.dataTypes,
    controlMutationDefaults: sqliteStack.controlMutationDefaults,
    generatorFunctions: sqliteStack.generatorFunctions,
    resolvedInputs: [schemaPath],
  });
}

async function applyContract(connectionString: string, contract: Contract<SqlStorage>) {
  const familyInstance = sql.create(controlStack);
  const driver = await postgresDriver.create(connectionString);
  try {
    const planResult = postgres.createPlanner(postgresAdapter.create(controlStack)).plan({
      contract,
      schema: await familyInstance.introspect({ driver }),
      policy: INIT_ADDITIVE_POLICY,
      fromContract: null,
      origin: null,
      statements: [],
      frameworkComponents: postgresFrameworkComponents,
      spaceId: APP_SPACE_ID,
      snapshotsImportPath: '../../snapshots',
    });
    if (planResult.kind !== 'success') {
      throw new Error(`planner failed: ${JSON.stringify(planResult)}`);
    }
    const { plan } = planResult;
    await createPrismaTables(driver);
    const runResult = await postgres.createRunner(familyInstance).execute({
      driver,
      perSpaceOptions: [
        {
          space: APP_SPACE_ID,
          plan,
          migrationEdges: [
            buildFabricatedMigrationEdge({
              currentSignatureStorageHash: plan.origin?.storageHash,
              destinationStorageHash: plan.destination.storageHash,
              operationCount: plan.operations.length,
            }),
          ],
          driver,
          destinationContract: contract,
          policy: INIT_ADDITIVE_POLICY,
          frameworkComponents: postgresFrameworkComponents,
        },
      ],
    });
    if (!runResult.ok) {
      throw new Error(`runner failed: ${JSON.stringify(runResult.failure)}`);
    }
  } finally {
    await driver.close();
  }
}

describe('PSL number defaults keep every digit', () => {
  it(
    'emits decimal and big integer defaults with every digit, applies them, and verifies strictly, while rounded ones mismatch',
    async () => {
      const authored = await authorSqlContractFromPsl(schema);
      expect(authored.diagnostics).toEqual([]);
      const contract = authored.contract;
      if (contract === undefined) throw new Error('authoring produced no contract');

      const defaultOf = (column: string) => findStorageColumn(contract, column)?.['default'];
      expect({
        long: defaultOf('long'),
        tiny: defaultOf('tiny'),
        negative: defaultOf('negative'),
        whole: defaultOf('whole'),
        scaledTrailingZeros: defaultOf('scaledTrailingZeros'),
        bareTrailingZeros: defaultOf('bareTrailingZeros'),
        bareLong: defaultOf('bareLong'),
        negativeZero: defaultOf('negativeZero'),
        leadingZeros: defaultOf('leadingZeros'),
        leadingZeroFraction: defaultOf('leadingZeroFraction'),
        big: defaultOf('big'),
        smallestBig: defaultOf('smallestBig'),
        safeBig: defaultOf('safeBig'),
        decimals: defaultOf('decimals'),
        bareDecimals: defaultOf('bareDecimals'),
        bigs: defaultOf('bigs'),
        count: defaultOf('count'),
        ratio: defaultOf('ratio'),
      }).toEqual({
        long: { kind: 'literal', value: '12345678901234567890.123456789000000000000000000000' },
        tiny: { kind: 'literal', value: '0.000000000000000001000000000000' },
        negative: { kind: 'literal', value: '-1.250000000000000000000000000000' },
        whole: { kind: 'literal', value: '10.000000000000000000000000000000' },
        scaledTrailingZeros: { kind: 'literal', value: '1.50' },
        bareTrailingZeros: { kind: 'literal', value: '1.50' },
        bareLong: { kind: 'literal', value: '12345678901234567890.123456789' },
        negativeZero: { kind: 'literal', value: '0' },
        leadingZeros: { kind: 'literal', value: '7' },
        leadingZeroFraction: { kind: 'literal', value: '0.10' },
        big: { kind: 'literal', value: '9007199254740993' },
        smallestBig: { kind: 'literal', value: '-9223372036854775808' },
        safeBig: { kind: 'literal', value: '42' },
        decimals: {
          kind: 'literal',
          value: [
            '12345678901234567890.123456789000000000000000000000',
            '-0.000000000000000001000000000000',
            '1.500000000000000000000000000000',
          ],
        },
        bareDecimals: { kind: 'literal', value: ['1.50', '0', '7'] },
        bigs: { kind: 'literal', value: ['9007199254740993', '-1'] },
        count: { kind: 'literal', value: -5 },
        ratio: { kind: 'literal', value: 1.5 },
      });

      const rounded = await authorSqlContractFromPsl(
        schema
          .replace('@default(12345678901234567890.123456789)', '@default(12345678901234567000)')
          .replace('Decimal(as: string)  @default(1.50)', 'Decimal(as: string)  @default(1.5)')
          .replace('@default(9007199254740993)', '@default(9007199254740992)'),
      );
      const roundedContract = rounded.contract;
      if (roundedContract === undefined) throw new Error('authoring produced no contract');

      const serializer = new PostgresContractSerializer();
      await withDevDatabase(async ({ connectionString }) => {
        await applyContract(connectionString, contract);

        const result = await runSchemaVerify(
          connectionString,
          serializer.serializeContract(contract),
          { strict: true },
        );
        expect(result.schema.issues).toEqual([]);
        expect(result.ok).toBe(true);

        const roundedResult = await runSchemaVerify(
          connectionString,
          serializer.serializeContract(roundedContract),
          { strict: true },
        );
        expect(roundedResult.schema.issues.map((issue) => issue.path.join('/')).sort()).toEqual([
          'database/public/NumberDefault/column:bareTrailingZeros/default',
          'database/public/NumberDefault/column:big/default',
          'database/public/NumberDefault/column:long/default',
        ]);
      });
    },
    timeouts.spinUpPpgDev,
  );
});

describe('PSL number defaults on columns whose data type casts from no number', () => {
  it('refuse a number on a Postgres bytea column, naming the cast it would need', async () => {
    await expect(
      authorSqlContractFromPsl('model Payload {\n  id Int @id\n  data Bytes @default(1234)\n}'),
    ).resolves.toMatchObject({
      ok: false,
      diagnostics: [
        expect.objectContaining({
          code: 'PSL_VALUE_TYPE_INCOMPATIBLE',
          message: 'Field "Payload.data": Expected bytea`...`',
        }),
      ],
    });
  });

  it('refuse a number on a SQLite datetime column, whose type casts from nothing', async () => {
    const result = await authorSqliteContractFromPsl(
      'model Event {\n  id Int @id\n  at DateTime @default(0)\n}',
    );
    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.failure.diagnostics).toEqual([
      expect.objectContaining({
        code: 'PSL_VALUE_TYPE_INCOMPATIBLE',
        message: 'Field "Event.at": Expected datetime`...`',
      }),
    ]);
  });
});
