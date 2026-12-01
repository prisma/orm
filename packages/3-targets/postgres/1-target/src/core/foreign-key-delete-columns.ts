import type { ReferentialAction } from '@internal/sql-contract/types';
import { postgresError } from './errors';

/** Normalize PostgreSQL's optional delete-action column set to foreign-key order. */
export function normalizeForeignKeyDeleteColumns(input: {
  readonly columns: readonly string[];
  readonly onDelete?: ReferentialAction;
  readonly onDeleteColumns?: readonly string[];
}): readonly string[] | undefined {
  const columns = input.onDeleteColumns;
  if (columns === undefined) return undefined;
  if (
    (input.onDelete !== 'setNull' && input.onDelete !== 'setDefault') ||
    columns.length === 0 ||
    new Set(columns).size !== columns.length ||
    columns.some((column) => !input.columns.includes(column))
  ) {
    throw postgresError(
      'CONTRACT.ARGUMENT_INVALID',
      'onDeleteColumns must be a nonempty, distinct subset of the foreign-key columns and requires setNull or setDefault',
    );
  }
  return Object.freeze(input.columns.filter((column) => columns.includes(column)));
}
