import type { SqlMigrationPlanOperationStep } from '@internal/family-sql/control';
import { type IndexColumn, indexColumnName } from '@internal/sql-schema-ir/naming';
import { escapeLiteral, quoteIdentifier } from '../../sql-utils';

/**
 * A column as `pragma_table_info` reports it. SQLite keeps a column's declared type as written, so
 * the type the migration writes is compared with it.
 */
export interface ColumnShape {
  readonly name: string;
  readonly typeSql: string;
  readonly notNull: boolean;
  /** The column's 1-based position in the primary key, 0 when it is not part of it. */
  readonly primaryKeyPosition: number;
}

function text(value: string): string {
  return `'${escapeLiteral(value)}'`;
}

function columnRow(column: ColumnShape): string {
  return `(${text(column.name)}, ${text(column.typeSql.toLowerCase())}, ${column.notNull ? 1 : 0}, ${column.primaryKeyPosition})`;
}

/** Checks that the table has exactly these columns, each with its type, nullability and primary key position. */
export function tableColumnsCheck(
  tableName: string,
  columns: readonly ColumnShape[],
): SqlMigrationPlanOperationStep {
  const info = `pragma_table_info(${text(tableName)})`;
  return {
    description: `verify table "${tableName}" has exactly its columns`,
    sql:
      `SELECT (SELECT COUNT(*) FROM ${info}) = ${columns.length}` +
      ` AND (SELECT COUNT(*) FROM ${info} WHERE (name, LOWER(type), "notnull", pk) IN (VALUES ${columns.map(columnRow).join(', ')})) = ${columns.length}`,
  };
}

/** Checks the column's type and nullability. */
export function columnShapeCheck(
  tableName: string,
  column: { readonly name: string; readonly typeSql: string; readonly notNull: boolean },
): SqlMigrationPlanOperationStep {
  return {
    description: `verify column "${column.name}" on "${tableName}" has type ${column.typeSql} and ${column.notNull ? 'is required' : 'is optional'}`,
    sql: `SELECT COUNT(*) > 0 FROM pragma_table_info(${text(tableName)}) WHERE name = ${text(column.name)} AND LOWER(type) = ${text(column.typeSql.toLowerCase())} AND "notnull" = ${column.notNull ? 1 : 0}`,
  };
}

/** Checks that the column takes NULL, or that no row holds `value` in it. */
export function columnTakesNullOrValueAbsentCheck(
  tableName: string,
  columnName: string,
  value: string | number,
  description: string,
): SqlMigrationPlanOperationStep {
  return {
    description,
    sql: `SELECT (SELECT COUNT(*) > 0 FROM pragma_table_info(${text(tableName)}) WHERE name = ${text(columnName)} AND "notnull" = 0) OR NOT EXISTS (SELECT 1 FROM ${quoteIdentifier(tableName)} WHERE ${quoteIdentifier(columnName)} = ?1) AS result`,
    params: [value],
  };
}

function describedIndexColumn(column: IndexColumn): string {
  if (typeof column === 'string' || column.direction === undefined) return indexColumnName(column);
  return `${column.name} ${column.direction.toUpperCase()}`;
}

/** Checks that the index is on the table, covers exactly these columns in this order, each sorted in the direction it states, and is unique or not. */
export function indexDefinitionCheck(
  tableName: string,
  indexName: string,
  columns: readonly IndexColumn[],
  unique: boolean,
): SqlMigrationPlanOperationStep {
  const positions = columns
    .map((column, seqno) => {
      const descending = typeof column !== 'string' && column.direction === 'desc';
      return `(${seqno}, ${text(indexColumnName(column))}, ${descending ? 1 : 0})`;
    })
    .join(', ');
  const keys = `(SELECT seqno, name, "desc" FROM pragma_index_xinfo(${text(indexName)}) WHERE "key" = 1)`;
  return {
    description: `verify index "${indexName}" on "${tableName}" covers (${columns.map(describedIndexColumn).join(', ')})`,
    sql:
      `SELECT EXISTS (SELECT 1 FROM pragma_index_list(${text(tableName)}) WHERE name = ${text(indexName)} AND "unique" = ${unique ? 1 : 0})` +
      ` AND (SELECT COUNT(*) FROM ${keys}) = ${columns.length}` +
      ` AND (SELECT COUNT(*) FROM ${keys} WHERE (seqno, name, "desc") IN (VALUES ${positions})) = ${columns.length}`,
  };
}
