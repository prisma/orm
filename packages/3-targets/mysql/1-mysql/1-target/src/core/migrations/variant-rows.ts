import {
  type VariantStorageMove,
  variantRowsNotMovedMeta,
  variantRowsText,
  variantStorageMoveCheckId,
  variantStorageMoveCheckText,
} from '@internal/family-sql/control';
import type { RequiredInVariants } from '@internal/sql-contract/check-expressions';
import { quoteIdentifier, quoteLiteral } from '../sql-utils';
import { type Op, step } from './operations';
import { buildTargetDetails } from './planner-target-details';

/** The SQL condition that holds for the rows of `variants`: ``` `type` IN ('bug') ```. */
export function variantRowsCondition(variants: RequiredInVariants): string {
  return `${quoteIdentifier(variants.discriminatorColumn)} IN (${variants.values.map(quoteLiteral).join(', ')})`;
}

/**
 * A check, and nothing else, that stops the migration while the base table holds rows of a variant that moves between that table and a table of its own. The planner writes it first in such a plan, since the plan does not move the variant's rows; its description says how to write the move by hand.
 */
export function requireNoVariantRows(move: VariantStorageMove, targetId: string): Op {
  const { table, rows } = move;
  return {
    id: variantStorageMoveCheckId(table, rows),
    label: `Check that "${table}" holds no row ${variantRowsText(rows)}`,
    operationClass: 'additive',
    target: { id: targetId, details: buildTargetDetails('table', table) },
    precheck: [
      {
        ...step(
          variantStorageMoveCheckText(move),
          `SELECT NOT EXISTS (SELECT 1 FROM ${quoteIdentifier(table)} WHERE ${variantRowsCondition(rows)}) AS result`,
        ),
        meta: variantRowsNotMovedMeta(move),
      },
    ],
    execute: [],
    postcheck: [],
  };
}
