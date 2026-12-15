import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type Contract, coreHash, profileHash } from '@internal/contract/types';
import sqliteDriverDescriptor, {
  SqliteControlDriver as DriverSqliteControlDriver,
} from '@internal/driver-sqlite/control';
import sqlFamilyDescriptor, { type SqlMigrationPlanOperation } from '@internal/family-sql/control';
import { createMigrationPlan } from '@internal/family-sql/test';
import {
  APP_SPACE_ID,
  createControlStack,
  type MigrationPlan,
  type MigrationRunnerFailure,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import type { AggregateMigrationEdgeRef } from '@internal/migration-tools/aggregate';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';
import { applyInstalledContractSpace } from '@internal/migration-tools/spaces';
import { SqlStorage } from '@internal/sql-contract/types';
import type { SqlExecuteRequest } from '@internal/sql-relational-core/ast';
import { SqlSchemaIR } from '@internal/sql-schema-ir/types';
import sqliteTargetDescriptor from '@internal/target-sqlite/control';
import type { SqlitePlanTargetDetails } from '@internal/target-sqlite/planner-target-details';
import { sqliteCreateNamespace } from '@internal/target-sqlite/types';
import { applicationDomainOf } from '@repo/test-utils';
import sqliteAdapterDescriptor from '../../../src/exports/control';

export const contract: Contract<SqlStorage> = {
  target: 'sqlite',
  targetFamily: 'sql',
  profileHash: profileHash('test'),
  storage: new SqlStorage({
    storageHash: coreHash('contract'),
    namespaces: {
      [UNBOUND_NAMESPACE_ID]: sqliteCreateNamespace({
        id: UNBOUND_NAMESPACE_ID,
        entries: {
          table: {
            user: {
              columns: {
                id: { dataType: 'sqlite/integer', codecId: 'sqlite/integer@1', nullable: false },
                email: { dataType: 'sqlite/text', codecId: 'sqlite/text@1', nullable: false },
              },
              primaryKey: { columns: ['id'] },
              uniques: [{ columns: ['email'] }],
              indexes: [{ name: 'user_email_idx', columns: ['email'], unique: false }],
              foreignKeys: [],
            },
          },
        },
      }),
    },
  }),
  roots: {},
  domain: applicationDomainOf({ models: {} }),
  requiredCapabilities: [],
  extensions: {},
  meta: {},
};

export const emptySchema = new SqlSchemaIR({
  tables: {},
});

const controlStack = createControlStack({
  family: sqlFamilyDescriptor,
  target: sqliteTargetDescriptor,
  adapter: sqliteAdapterDescriptor,
  driver: sqliteDriverDescriptor,
  extensions: [],
});
export const familyInstance = sqlFamilyDescriptor.create(controlStack);
export const controlAdapter = sqliteAdapterDescriptor.create(controlStack);

export const frameworkComponents = [
  sqliteTargetDescriptor,
  sqliteAdapterDescriptor,
  sqliteDriverDescriptor,
] as const;

export type SqliteControlDriver = {
  readonly familyId: 'sql';
  readonly targetId: 'sqlite';
  query<Row = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<{ readonly rows: Row[] }>;
  close(): Promise<void>;
};

export interface TestDatabase {
  readonly driver: SqliteControlDriver & { db: DatabaseSync };
  readonly path: string;
  cleanup(): void;
}

/**
 * A new database in a temporary directory. It has Prisma's own tables, created as the commands create them, by applying the target's `_prisma` contract space, unless `prismaTables` is `false`.
 */
export async function createTestDatabase(
  options: { readonly prismaTables?: boolean } = {},
): Promise<TestDatabase> {
  const testDb = createEmptyTestDatabase();
  if (options.prismaTables !== false) await createPrismaTables(testDb.driver);
  return testDb;
}

/** Creates Prisma's own tables as the commands do: by applying the target's `_prisma` contract space. */
export async function createPrismaTables(driver: SqliteControlDriver): Promise<void> {
  const contractSpace = sqliteTargetDescriptor.contractSpace;
  if (contractSpace === undefined) {
    throw new Error('the SQLite target descriptor carries no contract space');
  }
  const result = await applyInstalledContractSpace({
    spaceId: PRISMA_CONTRACT_SPACE_ID,
    contractSpace,
    driver,
    familyInstance,
    migrations: sqliteTargetDescriptor.migrations,
    frameworkComponents,
  });
  if (!result.ok) {
    throw new Error(formatRunnerFailure(result.failure));
  }
}

function createEmptyTestDatabase(): TestDatabase {
  const dir = mkdtempSync(join(tmpdir(), 'prisma-sqlite-test-'));
  const dbPath = join(dir, 'test.db');
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON');

  const driver = Object.assign(new DriverSqliteControlDriver(db, dbPath), { db });

  return {
    driver,
    path: dbPath,
    cleanup() {
      try {
        db.close();
      } catch {
        // already closed
      }
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** The driver, with the message of every error its queries throw replaced, so a test can show the runner does not read it. */
export function withRewordedQueryErrors(driver: TestDatabase['driver']): TestDatabase['driver'] {
  const query = <Row = Record<string, unknown>>(sql: string, params?: readonly unknown[]) =>
    driver.query<Row>(sql, params).catch((error: unknown) => {
      if (error instanceof Error) {
        Object.defineProperty(error, 'message', { value: 'reworded by the test' });
      }
      throw error;
    });
  return new Proxy(driver, {
    get: (target, key, receiver) => (key === 'query' ? query : Reflect.get(target, key, receiver)),
  });
}

export function createFailingPlan() {
  return createMigrationPlan<SqlitePlanTargetDetails>({
    targetId: 'sqlite',
    spaceId: APP_SPACE_ID,
    origin: null,
    destination: toPlanContractInfo(contract),
    operations: [
      {
        id: 'table.user',
        label: 'Failing operation',
        summary: 'Precheck always fails',
        operationClass: 'additive',
        target: {
          id: 'sqlite',
          details: { objectType: 'table', name: 'user' },
        },
        precheck: [{ description: 'always false', sql: 'SELECT 0' }],
        execute: [],
        postcheck: [],
      },
    ],
    providedInvariants: [],
  });
}

export function toPlanContractInfo(c: Contract<SqlStorage>) {
  return { storageHash: c.storage.storageHash, profileHash: c.profileHash };
}

export function synthEdges(plan: MigrationPlan): readonly AggregateMigrationEdgeRef[] {
  return [
    buildFabricatedMigrationEdge({
      currentSignatureStorageHash: plan.origin?.storageHash,
      destinationStorageHash: plan.destination.storageHash,
      operationCount: plan.operations.length,
    }),
  ];
}

export const LEDGER_TEST_SPACE_ID = 'ledger-test';

export function createLedgerTestPlan(options: {
  readonly destinationHash: string;
  readonly operations: readonly SqlMigrationPlanOperation<SqlitePlanTargetDetails>[];
  readonly migrationEdges: readonly AggregateMigrationEdgeRef[];
}) {
  return createMigrationPlan<SqlitePlanTargetDetails>({
    targetId: 'sqlite',
    spaceId: LEDGER_TEST_SPACE_ID,
    origin: null,
    destination: { storageHash: options.destinationHash, profileHash: contract.profileHash },
    operations: options.operations,
    providedInvariants: [],
  });
}

export async function executeStatement(
  driver: SqliteControlDriver,
  statement: SqlExecuteRequest,
): Promise<void> {
  if (statement.params && statement.params.length > 0) {
    await driver.query(statement.sql, statement.params);
    return;
  }
  await driver.query(statement.sql);
}

export function formatRunnerFailure(failure: MigrationRunnerFailure): string {
  const parts = [`[${failure.code}] ${failure.message}`];
  if (failure.why) {
    parts.push(`  why: ${failure.why}`);
  }
  const issues = failure.meta.schemaIssues;
  if (issues !== undefined) {
    for (const issue of issues) {
      parts.push(`  - ${JSON.stringify(issue)}`);
    }
  } else {
    parts.push(`  meta: ${JSON.stringify(failure.meta, null, 2)}`);
  }
  return parts.join('\n');
}

/** No space other than `_prisma`, whose rows the test database's setup writes, has a signature or a ledger row. */
export async function expectNoSignatureOrLedgerWrites(driver: SqliteControlDriver): Promise<void> {
  const [signatures, ledgerRows] = await Promise.all(
    ['prisma_signatures', 'prisma_ledger'].map(async (table) => {
      const exists = await driver.query<{ cnt: number }>(
        "SELECT COUNT(*) as cnt FROM sqlite_master WHERE type = 'table' AND name = ?",
        [table],
      );
      if (exists.rows[0]!.cnt === 0) return 0;
      const counted = await driver.query<{ cnt: number }>(
        `SELECT COUNT(*) as cnt FROM ${table} WHERE space <> ?`,
        [PRISMA_CONTRACT_SPACE_ID],
      );
      return counted.rows[0]!.cnt;
    }),
  );
  if (signatures !== 0) {
    throw new Error(`Expected no signature writes but found ${signatures} rows`);
  }
  if (ledgerRows !== 0) {
    throw new Error(`Expected no ledger writes but found ${ledgerRows} rows`);
  }
}

export { createMigrationPlan, sqliteDriverDescriptor, sqliteTargetDescriptor };
