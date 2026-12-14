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

export const signatureRow = {
  space: 'app',
  core_hash: 'sha256:core',
  profile_hash: 'sha256:profile',
  invariants: '["b","a"]',
  signed_at: '2024-01-02 03:04:05.678',
};

/** An error as the MySQL driver reports a failed statement: the server's error, with its number, as the cause. */
export function serverError(errno: number, message: string): Error {
  return new Error(message, { cause: Object.assign(new Error(message), { errno }) });
}

export const ER_NO_SUCH_TABLE = 1146;
export const ER_TABLEACCESS_DENIED_ERROR = 1142;

/** The table a statement that only checks the role can open one names. */
export function probedTable(sql: string): string | undefined {
  return /^SELECT 1 FROM `(\w+)` LIMIT 0$/.exec(sql)?.[1];
}

export function catalogDriver(tables: readonly string[], rows: readonly Record<string, unknown>[]) {
  return recordingDriver((sql, params) => {
    const probed = probedTable(sql);
    if (probed !== undefined) {
      if (tables.includes(probed)) return [];
      throw serverError(ER_NO_SUCH_TABLE, `Table 'db.${probed}' doesn't exist`);
    }
    if (sql.includes('information_schema.TABLES')) {
      return tables.includes(String(params[0])) ? [{ TABLE_NAME: params[0] }] : [];
    }
    if (sql.includes('AS result')) return [{ result: '0' }];
    return rows;
  });
}

/** The answer to the check that `prisma_signatures` has each column, with its data type, that every release reads the `_prisma` row through, for a table with `columns`. */
export function signatureColumnsAnswer(
  columns: Readonly<Record<string, string>>,
  params: readonly unknown[],
): readonly Record<string, unknown>[] {
  const pairs = params.slice(1);
  let matched = 0;
  for (let i = 0; i < pairs.length; i += 2) {
    if (columns[String(pairs[i])] === pairs[i + 1]) matched += 1;
  }
  return [{ result: matched * 2 === pairs.length ? '1' : '0' }];
}

export const PRISMAS_SIGNATURE_COLUMNS = {
  space: 'varchar',
  core_hash: 'varchar',
  profile_hash: 'varchar',
  invariants: 'text',
};
