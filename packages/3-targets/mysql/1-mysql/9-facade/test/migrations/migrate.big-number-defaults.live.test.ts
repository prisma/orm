import type { Contract } from '@internal/contract/types';
import type { MysqlControlDriver } from '@internal/driver-mysql/control';
import mysqlDriver from '@internal/driver-mysql/control';
import sql, { type SqlControlFamilyInstance } from '@internal/family-sql/control';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';
import type { SqlStorage } from '@internal/sql-contract/types';
import mysql from '@internal/target-mysql/control';
import { timeouts } from '@repo/test-utils';
import { withMysqlDatabase } from '@repo/test-utils/mysql-database';
import { describe, expect, it } from 'vitest';
import { emitFixture } from '../emit';
import { frameworkComponents } from '../example-contract';
import {
  applyPrismaContractSpace,
  controlStack,
  createAdapter,
  EVERY_CLASS,
  operationSql,
} from './planner-harness';

async function withDriver<T>(
  url: string,
  fn: (driver: MysqlControlDriver, family: SqlControlFamilyInstance) => Promise<T>,
): Promise<T> {
  const driver = await mysqlDriver.create(url);
  try {
    const family = sql.create(controlStack);
    await applyPrismaContractSpace(driver, family);
    return await fn(driver, family);
  } finally {
    await driver.close();
  }
}

async function planResult(
  driver: MysqlControlDriver,
  family: SqlControlFamilyInstance,
  contract: Contract<SqlStorage>,
) {
  return mysql.migrations.createPlanner(createAdapter()).plan({
    contract,
    schema: await family.introspect({ driver, contract }),
    policy: EVERY_CLASS,
    fromContract: null,
    origin: null,
    statements: [],
    frameworkComponents,
    spaceId: 'app',
    snapshotsImportPath: '../../snapshots',
  });
}

describe('a bare Decimal default on MySQL', { timeout: timeouts.databaseOperation }, () => {
  it('applies @default(1.50), which verifies strictly and plans nothing more, and reports a default that really differs', async () => {
    const contract = await emitFixture('big-number-defaults');
    await withMysqlDatabase(({ url }) =>
      withDriver(url, async (driver, family) => {
        const first = await planResult(driver, family, contract);
        if (first.kind !== 'success') throw new Error(JSON.stringify(first.conflicts));
        const ddl = (await operationSql(first.plan)).flatMap((operation) => operation.sql);
        const applied = await mysql.migrations.createRunner(family).execute({
          driver,
          perSpaceOptions: [
            {
              space: 'app',
              plan: first.plan,
              driver,
              destinationContract: contract,
              policy: EVERY_CLASS,
              frameworkComponents,
              strictVerification: false,
              migrationEdges: [
                buildFabricatedMigrationEdge({
                  currentSignatureStorageHash: undefined,
                  destinationStorageHash: first.plan.destination.storageHash,
                  operationCount: first.plan.operations.length,
                }),
              ],
            },
          ],
        });
        if (!applied.ok) throw applied.failure;
        const verify = async () =>
          family.verifySchema({
            contract,
            schema: await family.introspect({ driver, contract }),
            strict: true,
            frameworkComponents,
          });
        const verified = await verify();
        const again = await planResult(driver, family, contract);
        const { rows } = await driver.query<{ COLUMN_NAME: string; COLUMN_DEFAULT: string }>(
          "SELECT COLUMN_NAME, COLUMN_DEFAULT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Price' AND COLUMN_NAME <> 'id' ORDER BY COLUMN_NAME",
        );
        await driver.query('ALTER TABLE `Price` ALTER COLUMN `bare` SET DEFAULT 1.6');
        const changed = await verify();
        const planChanged = await planResult(driver, family, contract);
        expect({
          createTable: ddl.find((statement) => statement.startsWith('CREATE TABLE')),
          verified: verified.ok ? true : verified,
          planAgain: again.kind === 'success' ? again.plan.operations.length : again.conflicts,
          stored: rows,
          changedOk: changed.ok,
          changedBare: JSON.stringify(changed).includes('column:bare'),
          changedScaled: JSON.stringify(changed).includes('column:scaled'),
          planAfterChange:
            planChanged.kind === 'success'
              ? planChanged.plan.operations.length
              : planChanged.conflicts.map(({ kind, summary }) => ({ kind, summary })),
        }).toEqual({
          createTable: [
            'CREATE TABLE `Price` (',
            "  `bare` decimal(65,30) NOT NULL DEFAULT '1.5',",
            '  `id` int NOT NULL,',
            "  `scaled` decimal(10,2) NOT NULL DEFAULT '1.5',",
            '  PRIMARY KEY (`id`)',
            ')',
          ].join('\n'),
          verified: true,
          planAgain: 0,
          stored: [
            { COLUMN_NAME: 'bare', COLUMN_DEFAULT: `1.5${'0'.repeat(29)}` },
            { COLUMN_NAME: 'scaled', COLUMN_DEFAULT: '1.50' },
          ],
          changedOk: false,
          changedBare: true,
          changedScaled: false,
          planAfterChange: [
            {
              kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
              summary:
                "Changing a column's default is not yet supported by the migration planner (Price)",
            },
          ],
        });
      }),
    );
  });
});
