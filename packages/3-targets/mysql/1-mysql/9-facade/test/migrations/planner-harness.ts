import mysqlAdapter from '@internal/adapter-mysql/control';
import type { Contract } from '@internal/contract/types';
import mysqlDriver from '@internal/driver-mysql/control';
import sql, {
  type SqlControlFamilyInstance,
  type SqlMigrationPlanOperation,
} from '@internal/family-sql/control';
import type { SqlControlAdapter } from '@internal/family-sql/control-adapter';
import {
  type ControlDriverInstance,
  createControlStack,
  type MigrationOperationPolicy,
  type MigrationPlan,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import {
  applyInstalledContractSpace,
  type InstalledContractSpaceApplied,
} from '@internal/migration-tools/spaces';
import type { SqlStorage } from '@internal/sql-contract/types';
import mysql, { type MysqlPlanTargetDetails } from '@internal/target-mysql/control';
import type { MysqlPlanResult } from '@internal/target-mysql/migration';
import { createMysqlMigrationPlanner } from '@internal/target-mysql/migration';
import { blindCast } from '@internal/utils/casts';
import { frameworkComponents } from '../example-contract';

export const controlStack = createControlStack({
  family: sql,
  target: mysql,
  adapter: mysqlAdapter,
  driver: mysqlDriver,
});

/** Brings the `_prisma` space up to date, as every command that changes the database does first, so Prisma's own tables exist before a test runs the runner directly. */
export async function applyPrismaContractSpace(
  driver: ControlDriverInstance<'sql', 'mysql'>,
  family: SqlControlFamilyInstance,
): Promise<InstalledContractSpaceApplied> {
  if (mysql.contractSpace === undefined)
    throw new Error('The MySQL target carries no _prisma space.');
  const applied = await applyInstalledContractSpace({
    spaceId: PRISMA_CONTRACT_SPACE_ID,
    contractSpace: mysql.contractSpace,
    driver,
    familyInstance: family,
    migrations: mysql.migrations,
    frameworkComponents,
  });
  return applied.assertOk();
}

export function createAdapter(): SqlControlAdapter<'mysql'> {
  return mysqlAdapter.create(controlStack);
}

export function createPlanner() {
  return createMysqlMigrationPlanner(createAdapter(), {
    targetId: mysql.targetId,
  });
}

export const ADDITIVE: MigrationOperationPolicy = { allowedOperationClasses: ['additive'] };
export const EVERY_CLASS: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'],
};

/** Plans `contract` against the schema `from` describes, as `migration plan` does offline. */
export function planFrom(
  from: Contract<SqlStorage> | null,
  contract: Contract<SqlStorage>,
  policy: MigrationOperationPolicy = EVERY_CLASS,
): MysqlPlanResult {
  return createPlanner().plan({
    contract,
    schema: mysql.migrations.contractToSchema(from, frameworkComponents),
    policy,
    fromContract: from,
    origin: from === null ? null : { storageHash: from.storage.storageHash },
    statements: [],
    frameworkComponents,
    spaceId: 'app',
    snapshotsImportPath: '../../snapshots',
  });
}

/** Each operation of a plan as its id and the SQL it runs. */
export async function operationSql(plan: MigrationPlan) {
  const operations = blindCast<
    readonly SqlMigrationPlanOperation<MysqlPlanTargetDetails>[],
    'the MySQL planner produces MySQL operations'
  >(await Promise.all(plan.operations));
  return operations.map((operation) => ({
    id: operation.id,
    sql: operation.execute.map((step) => step.sql),
  }));
}

/** Each operation of a successful plan as its id and the SQL it runs. */
export function executedSql(result: MysqlPlanResult) {
  if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts));
  return operationSql(result.plan);
}
