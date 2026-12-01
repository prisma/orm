import type { ColumnDependent } from '@internal/family-sql/control';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import type { SqlTableIR } from '@internal/sql-schema-ir/types';
import { sqliteTableDependents } from '../../contract-free/table-dependents';

/**
 * The views and triggers that dropping `column` of `table` would fail on, break or lose.
 *
 * In place, the drop fails on a view or a trigger on the table that names the column, and succeeds
 * but leaves another table's trigger that names it failing, and a trigger on the table that names
 * it only in its `UPDATE OF` list never firing.
 *
 * A rebuild, which SQLite needs when the table's keys or indexes name the column, fails at its
 * rename on any view or other table's trigger that names the table, and drops the table's own
 * triggers, which nothing creates again.
 */
export function sqliteColumnDependents(
  table: SqlTableIR,
  column: string,
  rebuilt: boolean,
): readonly ColumnDependent[] {
  return sqliteTableDependents(table.annotations).flatMap(
    (dependent): readonly ColumnDependent[] => {
      const object = `${dependent.kind} "${dependent.name}"`;
      const usesColumn = dependent.columns.includes(column);
      if (rebuilt) {
        if (dependent.onTable) {
          return [
            {
              object,
              effect: 'lost',
              table: { namespaceId: UNBOUND_NAMESPACE_ID, table: table.name },
            },
          ];
        }
        return [
          usesColumn
            ? { object, name: dependent.name, effect: 'blocking' }
            : {
                object,
                name: dependent.name,
                effect: 'blocking',
                reason: `names table "${table.name}", which SQLite rebuilds to drop the column`,
              },
        ];
      }
      if (usesColumn) {
        return [
          {
            object,
            name: dependent.name,
            effect: dependent.kind === 'view' || dependent.onTable ? 'blocking' : 'broken',
          },
        ];
      }
      return dependent.updateOf.includes(column)
        ? [{ object, name: dependent.name, effect: 'broken', reason: 'fires on updates of it' }]
        : [];
    },
  );
}
