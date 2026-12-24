import type { IndexColumn } from '@internal/sql-schema-ir/naming';
import type { SqlSchemaIR } from '@internal/sql-schema-ir/types';
import { mysqlError } from '../errors';
import { quoteIdentifier } from '../sql-utils';

export function refuseIndexNulls(indexName: string, columns: readonly IndexColumn[]): void {
  for (const column of columns) {
    if (typeof column === 'string' || column.nulls === undefined) continue;
    throw mysqlError(
      'CONTRACT.INDEX_INVALID',
      `Index "${indexName}" orders nulls in column "${column.name}", but MySQL and MariaDB cannot order nulls in an index.`,
      {
        why: 'MySQL and MariaDB have no NULLS FIRST or NULLS LAST for an index column: nulls sort first in an ascending column and last in a descending one.',
        fix: `Remove \`nulls\` from column "${column.name}" of index "${indexName}".`,
        meta: { indexName, column: column.name },
      },
    );
  }
}

/** Refuses a contract whose indexes state operator classes, which this target would drop without a word. */
export function refuseOperatorClasses(schema: SqlSchemaIR): void {
  for (const table of Object.values(schema.tables)) {
    for (const { name, opclasses } of table.indexes) {
      if (opclasses === undefined) continue;
      throw mysqlError(
        'CONTRACT.INDEX_INVALID',
        `Index "${name}" on table "${table.name}" states operator classes, but MySQL and MariaDB have none.`,
        {
          why: 'An operator class says which operators a PostgreSQL index serves for a column.',
          fix: `Remove \`opclasses\` from index "${name}".`,
          meta: { indexName: name, opclasses },
        },
      );
    }
  }
}

function indexColumnSql(column: IndexColumn): string {
  if (typeof column === 'string') return quoteIdentifier(column);
  const name = quoteIdentifier(column.name);
  return column.direction === undefined ? name : `${name} ${column.direction.toUpperCase()}`;
}

export function indexColumnList(indexName: string, columns: readonly IndexColumn[]): string {
  refuseIndexNulls(indexName, columns);
  return columns.map(indexColumnSql).join(', ');
}
