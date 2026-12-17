import postgresAdapter from '@internal/adapter-postgres/control';
import type { Contract } from '@internal/contract/types';
import postgresDriver from '@internal/driver-postgres/control';
import sql from '@internal/family-sql/control';
import { INIT_ADDITIVE_POLICY } from '@internal/family-sql/test';
import {
  APP_SPACE_ID,
  createControlStack,
  type MigrationOperationPolicy,
} from '@internal/framework-components/control';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';
import type { SqlStorage } from '@internal/sql-contract/types';
import postgres from '@internal/target-postgres/control';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { timeouts, withDevDatabase } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { runSchemaVerify } from '../family.schema-verify.helpers';
import { createPrismaTables } from '../postgres-bootstrap';
import {
  authorSqlContractFromPsl,
  postgresFrameworkComponents,
} from '../scalar-lists/psl-list-authoring';

const schema = `model BigNumberDefault {
  id       Int                                 @id
  bare     Decimal                             @default(1.50)
  scaled   Decimal(precision: 10, scale: 2)    @default(1.50)
  list     Decimal[]                           @default([1.50, 2])
  printed  Decimal(as: string)                 @default(1.50)
}`;

const EVERY_CLASS: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive'],
};

const controlStack = createControlStack({
  family: sql,
  target: postgres,
  adapter: postgresAdapter,
  driver: postgresDriver,
  extensions: [],
});

async function withDriver<T>(
  connectionString: string,
  body: (driver: Awaited<ReturnType<typeof postgresDriver.create>>) => Promise<T>,
): Promise<T> {
  const driver = await postgresDriver.create(connectionString);
  try {
    return await body(driver);
  } finally {
    await driver.close();
  }
}

async function planOperations(
  connectionString: string,
  contract: Contract<SqlStorage>,
  fromContract: Contract<SqlStorage> | null,
  policy: MigrationOperationPolicy,
) {
  return withDriver(connectionString, async (driver) => {
    const planResult = postgres.createPlanner(postgresAdapter.create(controlStack)).plan({
      contract,
      schema: await sql.create(controlStack).introspect({ driver, contract }),
      policy,
      fromContract,
      origin: null,
      statements: [],
      frameworkComponents: postgresFrameworkComponents,
      spaceId: APP_SPACE_ID,
      snapshotsImportPath: '../../snapshots',
    });
    if (planResult.kind !== 'success') {
      throw new Error(`planner failed: ${JSON.stringify(planResult)}`);
    }
    return planResult.plan;
  });
}

async function applyContract(connectionString: string, contract: Contract<SqlStorage>) {
  const plan = await planOperations(connectionString, contract, null, INIT_ADDITIVE_POLICY);
  await withDriver(connectionString, async (driver) => {
    await createPrismaTables(driver);
    const familyInstance = sql.create(controlStack);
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
  });
}

async function setDatabaseDefault(connectionString: string, column: string, value: string) {
  await withDriver(connectionString, async (driver) => {
    await driver.query(
      `ALTER TABLE "BigNumberDefault" ALTER COLUMN "${column}" SET DEFAULT ${value}`,
      [],
    );
  });
}

async function authoredContract(): Promise<Contract<SqlStorage>> {
  const authored = await authorSqlContractFromPsl(schema);
  expect(authored.diagnostics).toEqual([]);
  if (authored.contract === undefined) throw new Error('authoring produced no contract');
  return authored.contract;
}

const verify = async (connectionString: string, contract: Contract<SqlStorage>) =>
  runSchemaVerify(connectionString, new PostgresContractSerializer().serializeContract(contract), {
    strict: true,
  });

const issuePaths = (issues: readonly { readonly path?: readonly string[] }[]) =>
  issues.map((issue) => issue.path?.join('/'));

describe('a Decimal default with trailing zeros, which a BigNumber does not keep', () => {
  it(
    'verifies with no findings after it is applied, and an unchanged contract plans no operations',
    async () => {
      const contract = await authoredContract();
      await withDevDatabase(async ({ connectionString }) => {
        await applyContract(connectionString, contract);

        const result = await verify(connectionString, contract);
        const plan = await planOperations(connectionString, contract, contract, EVERY_CLASS);

        expect({
          issues: result.schema.issues,
          ok: result.ok,
          operations: plan.operations,
        }).toEqual({ issues: [], ok: true, operations: [] });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'is still reported, and planned, where the database holds another value',
    async () => {
      const contract = await authoredContract();
      await withDevDatabase(async ({ connectionString }) => {
        await applyContract(connectionString, contract);
        await setDatabaseDefault(connectionString, 'bare', '1.6');

        const result = await verify(connectionString, contract);
        const plan = await planOperations(connectionString, contract, contract, EVERY_CLASS);

        expect({
          issues: issuePaths(result.schema.issues),
          ok: result.ok,
          plansAnOperation: plan.operations.length > 0,
        }).toEqual({
          issues: ['database/public/BigNumberDefault/column:bare/default'],
          ok: false,
          plansAnOperation: true,
        });
      });
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'is still reported for Decimal(as: string), which keeps the written form, where the database holds 1.5',
    async () => {
      const contract = await authoredContract();
      await withDevDatabase(async ({ connectionString }) => {
        await applyContract(connectionString, contract);
        await setDatabaseDefault(connectionString, 'printed', '1.5');

        const result = await verify(connectionString, contract);

        expect({ issues: issuePaths(result.schema.issues), ok: result.ok }).toEqual({
          issues: ['database/public/BigNumberDefault/column:printed/default'],
          ok: false,
        });
      });
    },
    timeouts.spinUpPpgDev,
  );
});
