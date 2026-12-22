import type { SqlMigrationPlanOperationStep } from '@internal/family-sql/control';
import type { BlockingObject } from '@internal/framework-components/control';
import { type } from 'arktype';
import { listed } from './schema-contents';

/** What a step's `meta.tableHoldsOnlyColumns` holds in an `ops.json`: a table, and the only columns it may have. */
export const TableHoldsOnlyColumnsJson = type({
  '+': 'reject',
  schema: 'string',
  table: 'string',
  columns: 'string[]',
});

export type TableHoldsOnlyColumns = typeof TableHoldsOnlyColumnsJson.infer;

const TableHoldsOnlyColumnsMeta = type({ tableHoldsOnlyColumns: TableHoldsOnlyColumnsJson });

/** The table a step checks has only certain columns, from its meta; when the check fails, the runner names the others. */
export function tableHoldsOnlyColumnsOf(
  step: SqlMigrationPlanOperationStep,
): TableHoldsOnlyColumns | undefined {
  const meta = TableHoldsOnlyColumnsMeta(step.meta ?? {});
  return meta instanceof type.errors ? undefined : meta.tableHoldsOnlyColumns;
}

export function unexpectedColumnsParams(holdsOnly: TableHoldsOnlyColumns): readonly string[] {
  return [holdsOnly.schema, holdsOnly.table, JSON.stringify(holdsOnly.columns)];
}

/**
 * The columns of table `$2` in schema `$1` other than those the JSON array `$3` names, each as the kind and the schema-qualified name PostgreSQL's `pg_identify_object` gives it, with the column's own name. Reads only the catalogues, so the role's privileges hide nothing.
 */
export const UNEXPECTED_COLUMNS_SQL = `SELECT o.type AS "kind", o.identity AS "name", a.attname::text AS "column"
FROM pg_catalog.pg_attribute a
JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN LATERAL pg_catalog.pg_identify_object('pg_catalog.pg_class'::regclass, c.oid, a.attnum) o
WHERE n.nspname = $1 AND c.relname = $2 AND a.attnum > 0 AND NOT a.attisdropped
  AND a.attname::text NOT IN (SELECT jsonb_array_elements_text($3::jsonb))
ORDER BY a.attnum`;

export interface UnexpectedColumn extends BlockingObject {
  readonly column: string;
}

/** What a runner failure says of the columns of a table that Prisma did not create there. */
export function unexpectedColumnsSummary(
  holdsOnly: TableHoldsOnlyColumns,
  columns: readonly UnexpectedColumn[],
): string {
  const noun = columns.length === 1 ? 'column' : 'columns';
  return `Table "${holdsOnly.schema}"."${holdsOnly.table}" has ${noun} ${listed(columns.map(({ column }) => column))}, which Prisma did not create and does not keep.`;
}
