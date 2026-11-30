import type { ColumnDependent } from '@internal/family-sql/control';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import type { SqlAnnotations, SqlTableIR } from '@internal/sql-schema-ir/types';
import { type } from 'arktype';

/**
 * A view or trigger whose SQL names a table, as introspection reads it from `sqlite_master` into the
 * table's `sqlite` annotations: `onTable` marks a trigger on the table itself, and `columns` lists
 * the table's columns its SQL names. A schema derived from a contract has none.
 */
const SqliteTableDependent = type({
  kind: "'view' | 'trigger'",
  name: 'string',
  onTable: 'boolean',
  columns: 'string[]',
});

const SqliteTableAnnotations = type({ sqlite: { dependents: SqliteTableDependent.array() } });

export type SqliteTableDependent = typeof SqliteTableDependent.infer;

function dependentsOf(table: SqlTableIR): readonly SqliteTableDependent[] {
  const read = SqliteTableAnnotations(table.annotations ?? {});
  return read instanceof type.errors ? [] : read.sqlite.dependents;
}

/** `annotations` with the columns each dependent names renamed by `columnName`, as SQLite rewrites them. */
export function withDependentColumnsRenamed(
  annotations: SqlAnnotations | undefined,
  columnName: (column: string) => string,
): SqlAnnotations | undefined {
  const read = SqliteTableAnnotations(annotations ?? {});
  if (read instanceof type.errors) return annotations;
  return {
    ...annotations,
    sqlite: {
      ...read.sqlite,
      dependents: read.sqlite.dependents.map((dependent) => ({
        ...dependent,
        columns: dependent.columns.map(columnName),
      })),
    },
  };
}

/**
 * The views and triggers that keep SQLite from dropping `column` of `table`. An in-place drop fails
 * on a view or a trigger that names the column. A rebuild, which SQLite needs when the table's keys
 * or indexes name the column, fails on any view or other table's trigger that names the table, and
 * drops the table's own triggers, which nothing creates again.
 */
export function sqliteColumnDependents(
  table: SqlTableIR,
  column: string,
  rebuilt: boolean,
): readonly ColumnDependent[] {
  return dependentsOf(table).flatMap((dependent): readonly ColumnDependent[] => {
    const object = `${dependent.kind} "${dependent.name}"`;
    if (rebuilt && dependent.onTable) {
      return [
        {
          object,
          table: { namespaceId: UNBOUND_NAMESPACE_ID, table: table.name },
          lostByDrop: true,
        },
      ];
    }
    return rebuilt || dependent.columns.includes(column) ? [{ object, table: undefined }] : [];
  });
}
