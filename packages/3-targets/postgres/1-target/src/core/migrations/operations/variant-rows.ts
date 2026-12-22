import {
  requiredColumnMeta,
  type VariantStorageMove,
  variantRowsNotMovedMeta,
  variantRowsText,
  variantStorageMoveCheckId,
  variantStorageMoveCheckText,
} from '@internal/family-sql/control';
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

/**
 * A check, and nothing else, that stops the migration while the base table holds rows of a variant that moves between that table and a table of its own. The planner writes it first in such a plan, since the plan does not move the variant's rows; its description says how to write the move by hand.
 */
export function requireNoVariantRows(schemaName: string, move: VariantStorageMove): Op {
  const { table, rows } = move;
  return {
    id: variantStorageMoveCheckId(table, rows),
    label: `Check that "${table}" holds no row ${variantRowsText(rows)}`,
    operationClass: 'additive',
    target: targetDetails('table', table, schemaName),
    precheck: [
      {
        ...step(
          variantStorageMoveCheckText(move),
          `SELECT NOT EXISTS (SELECT 1 FROM ${qualifyTableName(schemaName, table)} WHERE ${variantRowsCondition(rows)}) AS result`,
        ),
        meta: variantRowsNotMovedMeta(move),
      },
    ],
    execute: [],
    postcheck: [],
  };
}

/**
 * Sets `column` to NULL in the rows of `variants`, which no longer store a field in it, and leaves the rows of the other variants that still do as they are.
 */
export function clearVariantColumn(
  schemaName: string,
  tableName: string,
  columnName: string,
  variants: RequiredInVariants,
): Op {
  const rows = `the rows of "${tableName}" ${variantRowsText(variants)}`;
  return {
    id: `clearVariantColumn.${tableName}.${columnName}.${variants.values.join('.')}`,
    label: `Clear "${columnName}" in ${rows}`,
    operationClass: 'destructive',
    target: targetDetails('column', columnName, schemaName, tableName),
    precheck: [],
    execute: [
      step(
        `set "${columnName}" to NULL in ${rows}`,
        `UPDATE ${qualifyTableName(schemaName, tableName)} SET ${quoteIdentifier(columnName)} = NULL WHERE ${variantRowsCondition(variants)}`,
      ),
    ],
    postcheck: [],
  };
}
