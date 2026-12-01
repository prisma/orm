import type { SqlMigrationPlanOperation } from '@internal/family-sql/control';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { assembleMysqlCodecRegistry } from '@internal/target-mysql/codecs';
import mysqlControlTarget from '@internal/target-mysql/control';
import { mysqlDataTypes } from '@internal/target-mysql/data-types';
import { blindCast } from '@internal/utils/casts';
import { MysqlControlAdapter } from '../src/core/migrations/control-adapter';
import { readMysqlCatalog } from '../src/core/migrations/introspection-queries';

export function createAdapter(): MysqlControlAdapter<'mysql'> {
  return new MysqlControlAdapter(
    assembleMysqlCodecRegistry({}, []),
    mysqlDataTypes,
    'mysql',
    readMysqlCatalog,
  );
}

/** A driver that records each statement and answers it from `answer`. */
export function recordingDriver(
  answer: (
    sql: string,
    params: readonly unknown[],
  ) => readonly Record<string, unknown>[] = () => [],
): SqlControlDriverInstance<'mysql'> & { readonly statements: string[] } {
  const statements: string[] = [];
  return {
    familyId: 'sql',
    targetId: 'mysql',
    statements,
    async query<Row>(sql: string, params: readonly unknown[] = []) {
      statements.push(sql);
      return { rows: answer(sql, params) as Row[] };
    },
    async close() {},
  };
}

const CREATE_TABLE_OPERATIONS = [
  '_prisma.create-table.prisma_signatures',
  '_prisma.create-table.prisma_config',
  '_prisma.create-table.prisma_ledger',
];

/** The statements the first migration of the MySQL target's `_prisma` space creates Prisma's own tables with, taken from the migration itself, so these tests use the tables the commands create. */
export const PRISMA_TABLES_SQL: readonly string[] = (() => {
  const [migration] = mysqlControlTarget.contractSpace?.migrations ?? [];
  const operations = blindCast<
    readonly SqlMigrationPlanOperation<unknown>[],
    'the bundled ops.json holds SQL operations'
  >(migration?.ops ?? []).filter((op) => CREATE_TABLE_OPERATIONS.includes(op.id));
  if (operations.length !== CREATE_TABLE_OPERATIONS.length) {
    throw new Error(
      `The first migration of the MySQL target's _prisma space has ${operations.map((op) => op.id).join(', ')}, not ${CREATE_TABLE_OPERATIONS.join(', ')}.`,
    );
  }
  return operations.flatMap((op) => op.execute.map((step) => step.sql));
})();

/** Creates Prisma's own tables as the `_prisma` space's first migration does. */
export async function createPrismaTables(driver: {
  query(sql: string): Promise<unknown>;
}): Promise<void> {
  for (const sql of PRISMA_TABLES_SQL) await driver.query(sql);
}
