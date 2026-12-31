import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { isReservedTableName } from '@internal/target-mysql/contract-free';
import { quoteIdentifier } from '@internal/target-mysql/sql-utils';
import { literalDefaultsFromCreateTable } from './create-table-defaults';
import type {
  MysqlCatalogRows,
  MysqlColumnRow,
  MysqlConstraintRow,
  MysqlForeignKeyRow,
  MysqlIndexRow,
} from './introspection';

const TABLES = `SELECT TABLE_NAME AS table_name
  FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'
  ORDER BY TABLE_NAME`;

const COLUMNS = `SELECT TABLE_NAME AS table_name, COLUMN_NAME AS column_name,
    ORDINAL_POSITION AS ordinal_position, COLUMN_DEFAULT AS column_default,
    IS_NULLABLE AS is_nullable, COLUMN_TYPE AS column_type, EXTRA AS extra
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
  ORDER BY TABLE_NAME, ORDINAL_POSITION`;

const INDEXES = `SELECT TABLE_NAME AS table_name, INDEX_NAME AS index_name,
    NON_UNIQUE AS non_unique, SEQ_IN_INDEX AS seq_in_index,
    COLUMN_NAME AS column_name, EXPRESSION AS expression, COLLATION AS collation
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
  ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`;

const CONSTRAINTS = `SELECT TABLE_NAME AS table_name, CONSTRAINT_NAME AS constraint_name,
    CONSTRAINT_TYPE AS constraint_type
  FROM information_schema.TABLE_CONSTRAINTS
  WHERE TABLE_SCHEMA = DATABASE()`;

const FOREIGN_KEYS = `SELECT k.TABLE_NAME AS table_name, k.CONSTRAINT_NAME AS constraint_name,
    k.COLUMN_NAME AS column_name, k.ORDINAL_POSITION AS ordinal_position,
    NULLIF(k.REFERENCED_TABLE_SCHEMA, k.TABLE_SCHEMA) AS referenced_table_schema,
    k.REFERENCED_TABLE_NAME AS referenced_table_name,
    k.REFERENCED_COLUMN_NAME AS referenced_column_name,
    r.UPDATE_RULE AS update_rule, r.DELETE_RULE AS delete_rule
  FROM information_schema.KEY_COLUMN_USAGE k
  JOIN information_schema.REFERENTIAL_CONSTRAINTS r
    ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA
    AND r.TABLE_NAME = k.TABLE_NAME
    AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
  WHERE k.TABLE_SCHEMA = DATABASE() AND k.REFERENCED_TABLE_NAME IS NOT NULL
  ORDER BY k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION`;

/** The `information_schema` queries the catalog is read with, one for each kind of row. */
export interface MysqlCatalogQueries {
  readonly tables: string;
  readonly columns: string;
  readonly indexes: string;
  readonly constraints: string;
  readonly foreignKeys: string;
}

export const MYSQL_CATALOG_QUERIES: MysqlCatalogQueries = {
  tables: TABLES,
  columns: COLUMNS,
  indexes: INDEXES,
  constraints: CONSTRAINTS,
  foreignKeys: FOREIGN_KEYS,
};

function extraFlags(extra: string): readonly string[] {
  return extra.toLowerCase().split(/\s+/);
}

/** A literal default whose 4-byte characters `information_schema` replaced with `?`, which `SHOW CREATE TABLE` still holds. */
function needsCreateTableDefault(row: MysqlColumnRow): boolean {
  if (row.column_default === null || !row.column_default.includes('?')) return false;
  const flags = extraFlags(row.extra);
  return !flags.includes('default_generated') && !flags.includes('auto_increment');
}

interface ShowCreateTableRow {
  readonly 'Create Table'?: string;
}

async function recoverLiteralDefaults(
  driver: SqlControlDriverInstance<string>,
  columns: readonly MysqlColumnRow[],
): Promise<readonly MysqlColumnRow[]> {
  const tables = [...new Set(columns.filter(needsCreateTableDefault).map((row) => row.table_name))];
  if (tables.length === 0) return columns;
  const recovered = new Map<string, ReadonlyMap<string, string>>();
  for (const table of tables) {
    const { rows } = await driver.query<ShowCreateTableRow>(
      `SHOW CREATE TABLE ${quoteIdentifier(table)}`,
    );
    const createTable = rows[0]?.['Create Table'];
    if (createTable !== undefined) {
      recovered.set(table, literalDefaultsFromCreateTable(createTable));
    }
  }
  return columns.map((row) => {
    if (!needsCreateTableDefault(row)) return row;
    const value = recovered.get(row.table_name)?.get(row.column_name);
    return value === undefined ? row : { ...row, column_default: value };
  });
}

/** Reads the catalog rows of the connection's database, leaving out Prisma's own tables, which belong to the `_prisma` contract space, not to the contract being introspected, in any letter case. */
export async function readMysqlCatalog(
  driver: SqlControlDriverInstance<string>,
  queries: MysqlCatalogQueries = MYSQL_CATALOG_QUERIES,
): Promise<MysqlCatalogRows> {
  const keep = <Row extends { readonly table_name: string }>(rows: readonly Row[]) =>
    rows.filter((row) => !isReservedTableName(row.table_name));
  const tables = await driver.query<{ table_name: string }>(queries.tables);
  const columns = await driver.query<MysqlColumnRow>(queries.columns);
  const indexes = await driver.query<MysqlIndexRow>(queries.indexes);
  const constraints = await driver.query<MysqlConstraintRow>(queries.constraints);
  const foreignKeys = await driver.query<MysqlForeignKeyRow>(queries.foreignKeys);
  const keptColumns = keep(columns.rows);
  return {
    tables: keep(tables.rows).map((row) => row.table_name),
    columns:
      queries === MYSQL_CATALOG_QUERIES
        ? await recoverLiteralDefaults(driver, keptColumns)
        : keptColumns,
    indexes: keep(indexes.rows),
    constraints: keep(constraints.rows),
    foreignKeys: keep(foreignKeys.rows),
  };
}
