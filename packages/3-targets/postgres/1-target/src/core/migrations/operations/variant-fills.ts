import { requiredColumnMeta, variantRowsText } from '@internal/family-sql/control';
import type { RequiredInVariants } from '@internal/sql-contract/check-expressions';
import { quoteIdentifier } from '../../sql-utils';
import { qualifyTableName, variantRowsCondition } from '../planner-sql-checks';
import { type Op, step, targetDetails } from './shared';

/**
 * Sets `column` to `value` in the rows of `variants` that hold NULL in it, and leaves the rows of every other variant as they are. The value is passed as a parameter, so the database reads it as the column's type. The check after it counts the variant's rows that still hold NULL.
 */
export function fillVariantColumn(
  schemaName: string,
  tableName: string,
  columnName: string,
  variants: RequiredInVariants,
  value: unknown,
): Op {
  const missing = `${quoteIdentifier(columnName)} IS NULL AND ${variantRowsCondition(variants)}`;
  const rows = `the rows of "${tableName}" ${variantRowsText(variants)}`;
  return {
    id: `fillVariantColumn.${tableName}.${columnName}.${variants.values.join('.')}`,
    label: `Fill "${columnName}" in ${rows}`,
    operationClass: 'data',
    target: targetDetails('column', columnName, schemaName, tableName),
    precheck: [],
    execute: [
      step(
        `fill "${columnName}" in ${rows} that hold NULL in it`,
        `UPDATE ${qualifyTableName(schemaName, tableName)} SET ${quoteIdentifier(columnName)} = $1 WHERE ${missing}`,
        [value],
      ),
    ],
    postcheck: [
      {
        ...step(
          `verify no row of "${tableName}" ${variantRowsText(variants)} holds NULL in "${columnName}"`,
          `SELECT NOT EXISTS (SELECT 1 FROM ${qualifyTableName(schemaName, tableName)} WHERE ${missing}) AS result`,
        ),
        meta: requiredColumnMeta(tableName, columnName, 'backfillMissedRows', variants),
      },
    ],
  };
}
