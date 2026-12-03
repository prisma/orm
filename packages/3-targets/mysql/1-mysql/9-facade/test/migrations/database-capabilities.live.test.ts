import mysqlAdapter from '@internal/adapter-mysql/control';
import type { Contract } from '@internal/contract/types';
import mysqlDriver, { type MysqlControlDriver } from '@internal/driver-mysql/control';
import sql, {
  parseDatabaseVersion,
  VERIFY_CODE_DATABASE_CAPABILITIES_NOT_PROVIDED,
} from '@internal/family-sql/control';
import { createControlStack } from '@internal/framework-components/control';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate';
import type { CapabilitiesByVersion } from '@internal/sql-contract/capability-providers';
import type { SqlStorage } from '@internal/sql-contract/types';
import mysql, { createMysqlControlTargetDescriptor } from '@internal/target-mysql/control';
import { mysqlCapabilitiesByVersion } from '@internal/target-mysql/server-version';
import { timeouts } from '@repo/test-utils';
import { withMysqlDatabase } from '@repo/test-utils/mysql-database';
import { describe, expect, it } from 'vitest';
import {
  defineContract,
  mysql8_4,
  mysqlDriver as mysqlDriverCapabilities,
} from '../../src/exports/contract-builder';
import { EVERY_CLASS } from './planner-harness';

const newerThanAnyMysql: CapabilitiesByVersion = { '99.0': mysqlCapabilitiesByVersion['8.4'] };

function componentsWith(table: CapabilitiesByVersion) {
  const target = createMysqlControlTargetDescriptor({
    descriptorMeta: mysql,
    versions: { database: 'MySQL', table },
  });
  const stack = createControlStack({
    family: sql,
    target,
    adapter: mysqlAdapter,
    driver: mysqlDriver,
  });
  return {
    target,
    family: sql.create(stack),
    adapter: mysqlAdapter.create(stack),
    frameworkComponents: [target, mysqlAdapter],
  };
}

function auditContract(requiredCapabilities: readonly string[]): Contract<SqlStorage> {
  const contract = defineContract(
    { requiredCapabilities: [...mysql8_4, ...mysqlDriverCapabilities] },
    ({ field, model, type }) => ({
      models: {
        AuditLog: model('AuditLog', {
          fields: { id: field.column(type.Int()).id(), action: field.column(type.String()) },
        }),
      },
    }),
  );
  return { ...contract, requiredCapabilities };
}

async function withDriver<T>(url: string, fn: (driver: MysqlControlDriver) => Promise<T>) {
  const driver = await mysqlDriver.create(url);
  try {
    return await fn(driver);
  } finally {
    await driver.close();
  }
}

async function serverVersionLabel(driver: MysqlControlDriver): Promise<string> {
  const { rows } = await driver.query<{ version: string }>('SELECT VERSION() AS version');
  const parsed = parseDatabaseVersion(String(rows[0]?.version));
  if (parsed === undefined) throw new Error('the server reported no version');
  return parsed.label;
}

async function tableNames(driver: MysqlControlDriver): Promise<readonly string[]> {
  const { rows } = await driver.query<{ TABLE_NAME: string }>(
    'SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME',
  );
  return rows.map((row) => row.TABLE_NAME);
}

describe('a MySQL server that does not provide what the contract requires', {
  timeout: timeouts.databaseOperation,
}, () => {
  it('db migrate refuses a server older than the first supported version, before any change', async () => {
    await withMysqlDatabase(({ url }) =>
      withDriver(url, async (driver) => {
        const { target, family, adapter, frameworkComponents } = componentsWith(newerThanAnyMysql);
        const contract = auditContract([...mysql8_4, ...mysqlDriverCapabilities]);
        const planned = target.migrations.createPlanner(adapter).plan({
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
        if (planned.kind !== 'success') throw new Error(JSON.stringify(planned.conflicts));
        const version = await serverVersionLabel(driver);

        const result = await target.migrations.createRunner(family).execute({
          driver,
          perSpaceOptions: [
            {
              space: 'app',
              plan: planned.plan,
              driver,
              destinationContract: contract,
              policy: EVERY_CLASS,
              frameworkComponents,
              strictVerification: false,
              migrationEdges: [
                buildFabricatedMigrationEdge({
                  currentSignatureStorageHash: undefined,
                  destinationStorageHash: planned.plan.destination.storageHash,
                  operationCount: planned.plan.operations.length,
                }),
              ],
            },
          ],
        });

        expect({
          failure: result.ok
            ? undefined
            : {
                code: result.failure.code,
                message: result.failure.message,
                databaseUnchanged: result.failure.meta?.['databaseUnchanged'],
              },
          tables: await tableNames(driver),
        }).toEqual({
          failure: {
            code: 'MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED',
            message: `This release of Prisma requires MySQL 99.0 or later. This database runs MySQL ${version}. Upgrade the database to MySQL 99.0 or later.`,
            databaseUnchanged: true,
          },
          tables: [],
        });
      }),
    );
  });

  it('db sign refuses the same server, from the version introspection records', async () => {
    await withMysqlDatabase(({ url }) =>
      withDriver(url, async (driver) => {
        const { family, frameworkComponents } = componentsWith(newerThanAnyMysql);
        const contract = auditContract([...mysql8_4, ...mysqlDriverCapabilities]);
        const version = await serverVersionLabel(driver);

        const result = family.verifySchema({
          contract,
          schema: await family.introspect({ driver, contract }),
          strict: false,
          frameworkComponents,
        });

        expect({ ok: result.ok, code: result.code, summary: result.summary }).toEqual({
          ok: false,
          code: VERIFY_CODE_DATABASE_CAPABILITIES_NOT_PROVIDED,
          summary: `This release of Prisma requires MySQL 99.0 or later. This database runs MySQL ${version}. Upgrade the database to MySQL 99.0 or later.`,
        });
      }),
    );
  });

  it('db sign names a capability no MySQL version provides', async () => {
    await withMysqlDatabase(({ url }) =>
      withDriver(url, async (driver) => {
        const { family, frameworkComponents } = componentsWith(mysqlCapabilitiesByVersion);
        const contract = auditContract(['db.notAThing']);

        const result = family.verifySchema({
          contract,
          schema: await family.introspect({ driver, contract }),
          strict: false,
          frameworkComponents,
        });

        expect({ ok: result.ok, code: result.code, summary: result.summary }).toEqual({
          ok: false,
          code: VERIFY_CODE_DATABASE_CAPABILITIES_NOT_PROVIDED,
          summary:
            "Your contract requires unrecognized database capabilities (db.notAThing). They are not provided by any known MySQL version. Remove them from your contract's required capabilities.",
        });
      }),
    );
  });
});
