import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import {
  type AnyExpression,
  type BinaryOp,
  type ColumnRef,
  OrderByItem,
} from '@internal/sql-relational-core/ast';
import { isOrderByNulls } from '@internal/sql-relational-core/family-wiring';
import { resolveColumn } from './column-codec';
import { ormError } from './orm-errors';
import type { AliasedTable } from './table-scope';
import { conjunctsOf } from './where-utils';

/**
 * A keyset needs an order and a cursor value for every order axis, so the order must not be empty and each item must be a plain column without null placement.
 */
export function assertCursorCompatibleOrder(
  orderBy: readonly OrderByItem[] | undefined,
): asserts orderBy is readonly OrderByItem[] {
  if (orderBy === undefined || orderBy.length === 0) {
    throw ormError(
      'ORM.ARGUMENT_INVALID',
      'cursor() needs an orderBy() to page by: without an order there is no position to resume from. Call orderBy() with the columns the cursor values belong to before cursor().',
      { meta: { method: 'cursor' } },
    );
  }
  orderBy.forEach((item, index) => {
    const position = index + 1;
    if (item.expr.kind !== 'column-ref') {
      throw ormError(
        'ORM.ARGUMENT_INVALID',
        `cursor() cannot key on orderBy item ${position}: it orders by an expression rather than a column, and relation orders, relation counts and operation results are not cursorable. Order by the model's own columns to paginate with a cursor.`,
        { meta: { method: 'cursor', position } },
      );
    }
    if (item.nulls !== undefined) {
      throw ormError(
        'ORM.ARGUMENT_INVALID',
        `cursor() cannot key on orderBy item ${position}: an order with nulls placement is not cursorable. Remove the nulls option to paginate with a cursor.`,
        { meta: { method: 'cursor', position, nulls: item.nulls } },
      );
    }
  });
}

const NULL_NEVER_COMPARES =
  'A cursor compares each ordered column with its value, and a comparison with a null is never true, so the pages would leave out rows without an error.';

/** Comparisons that are never true for a null. `notIn` is not one: with an empty list it is true for every row. */
const NULL_REJECTING_OPS: ReadonlySet<BinaryOp> = new Set([
  'eq',
  'neq',
  'gt',
  'gte',
  'lt',
  'lte',
  'like',
  'in',
]);

function leavesNullsOut(condition: AnyExpression, column: ColumnRef): boolean {
  const isColumn = (expr: AnyExpression) =>
    expr.kind === 'column-ref' && expr.table === column.table && expr.column === column.column;
  if (condition.kind === 'null-check') {
    return !condition.isNull && isColumn(condition.expr);
  }
  return (
    condition.kind === 'binary' &&
    NULL_REJECTING_OPS.has(condition.op) &&
    (isColumn(condition.left) || isColumn(condition.right))
  );
}

/**
 * Refuses an ordered column that may be null, unless a filter leaves its nulls out, and a cursor value that is null. The filter may be added after `cursor()`, so this is checked when the query is planned.
 */
export function assertCursorComparesNoNull(
  contract: Contract<SqlStorage>,
  table: AliasedTable,
  filters: readonly AnyExpression[],
  order: { readonly column: string; readonly position: number; readonly value: unknown },
): void {
  const { column, position, value } = order;
  const { namespaceId, tableName } = table.storage;
  const columnRef = table.column(column);
  if (
    resolveColumn(contract, namespaceId, tableName, column)?.nullable === true &&
    !filters.flatMap(conjunctsOf).some((condition) => leavesNullsOut(condition, columnRef))
  ) {
    throw ormError(
      'ORM.ARGUMENT_INVALID',
      `cursor() cannot key on orderBy item ${position}: column "${column}" may be null`,
      {
        why: NULL_NEVER_COMPARES,
        fix: "Leave the null rows out with a where() that calls isNotNull() on the column's field, order by columns that are never null, or paginate with limit() and offset().",
        meta: { method: 'cursor', position, column, problem: 'nullable-order-column' },
      },
    );
  }
  if (value === null) {
    throw ormError(
      'ORM.ARGUMENT_INVALID',
      `cursor() cannot start after a null: the value for column "${column}" is null`,
      {
        why: NULL_NEVER_COMPARES,
        fix: 'Pass the value the last row of the previous page has.',
        meta: { method: 'cursor', position, column, problem: 'null-cursor-value' },
      },
    );
  }
}

/**
 * Postgres requires the leading `ORDER BY` items to match the `DISTINCT ON` expressions, so the first `distinctOnCount` items must be plain columns; later items only choose which row represents each group and may be any expression.
 */
export function assertDistinctOnCompatibleOrder(
  orderBy: readonly OrderByItem[] | undefined,
  distinctOnCount: number,
): void {
  (orderBy ?? []).slice(0, distinctOnCount).forEach((item, index) => {
    const position = index + 1;
    if (item.expr.kind !== 'column-ref') {
      throw ormError(
        'ORM.ARGUMENT_INVALID',
        `distinctOn() needs its ${distinctOnCount} column(s) as the first orderBy items, but orderBy item ${position} orders by an expression rather than a column. Put the distinctOn columns first; relation orders, relation counts and operation results may follow them.`,
        { meta: { method: 'distinctOn', position, distinctOnCount } },
      );
    }
  });
}

export function checkedOrderByItem(
  dir: OrderByItem['dir'],
  expr: AnyExpression,
  options: { readonly nulls?: unknown } | undefined,
): OrderByItem {
  const nulls = options?.nulls;
  if (nulls !== undefined && !isOrderByNulls(nulls)) {
    throw ormError('ORM.ARGUMENT_INVALID', `${dir}() nulls must be "first" or "last"`, {
      meta: { method: dir, nulls: String(nulls) },
    });
  }
  return new OrderByItem(expr, dir, nulls);
}
