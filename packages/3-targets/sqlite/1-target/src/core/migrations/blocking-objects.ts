import type { SqlMigrationPlanOperationStep } from '@internal/family-sql/control';
import type { BlockingObject } from '@internal/framework-components/control';
import { type } from 'arktype';

/** What a step's `meta.tableDependents` holds in an `ops.json`: the table whose views and triggers the runner names when the step fails. */
export const TableDependentsJson = type({ '+': 'reject', table: 'string' });

/** What a step's `meta.tableHoldsOnlyColumns` holds in an `ops.json`: the table and the only columns it may have, whose other columns the runner names when the step fails. */
export const TableHoldsOnlyColumnsJson = type({
  '+': 'reject',
  table: 'string',
  columns: 'string[]',
});

/** What a step's `meta.tableNameTaken` holds in an `ops.json`: the name of one of Prisma's tables, whose index or view of that name the runner names when the step fails. */
export const TableNameTakenJson = type({ '+': 'reject', table: 'string' });

const TableDependentsMeta = type({ tableDependents: TableDependentsJson });
const TableNameTakenMeta = type({ tableNameTaken: TableNameTakenJson });
const TableHoldsOnlyColumnsMeta = type({ tableHoldsOnlyColumns: TableHoldsOnlyColumnsJson });

export function tableDependentsOf(
  step: SqlMigrationPlanOperationStep,
): typeof TableDependentsJson.infer | undefined {
  const meta = TableDependentsMeta(step.meta ?? {});
  return meta instanceof type.errors ? undefined : meta.tableDependents;
}

export function tableNameTakenOf(
  step: SqlMigrationPlanOperationStep,
): typeof TableNameTakenJson.infer | undefined {
  const meta = TableNameTakenMeta(step.meta ?? {});
  return meta instanceof type.errors ? undefined : meta.tableNameTaken;
}

export function tableHoldsOnlyColumnsOf(
  step: SqlMigrationPlanOperationStep,
): typeof TableHoldsOnlyColumnsJson.infer | undefined {
  const meta = TableHoldsOnlyColumnsMeta(step.meta ?? {});
  return meta instanceof type.errors ? undefined : meta.tableHoldsOnlyColumns;
}

/**
 * The views and triggers that name table `?1` where the name stands alone, or are triggers on it, and the other tables whose foreign keys reference it, as the first migration of the `_prisma` space finds them, with their kind and name.
 */
export const TABLE_DEPENDENTS_SQL = `SELECT "kind", "name" FROM (
  SELECT type AS "kind", name AS "name" FROM sqlite_master
  WHERE type IN ('view', 'trigger')
    AND (tbl_name = ?1 COLLATE NOCASE OR ' ' || lower(sql) || ' ' GLOB '*[^a-z0-9_$]' || lower(?1) || '[^a-z0-9_$]*')
  UNION
  SELECT 'table', m.name FROM sqlite_master m, pragma_foreign_key_list(m.name) f
  WHERE m.type = 'table' AND NOT (m.name = ?1 COLLATE NOCASE) AND f."table" = ?1 COLLATE NOCASE
)
ORDER BY "kind", "name"`;

/** The indexes and views named `?1`, compared as SQLite compares names. A trigger has names of its own, so it does not count. */
export const NAME_TAKEN_SQL = `SELECT type AS "kind", name AS "name" FROM sqlite_master
WHERE type IN ('index', 'view') AND name = ?1 COLLATE NOCASE
ORDER BY type, name`;

/** The columns of table `?1`, under the name the database gives it, other than those the JSON array `?2` names. Generated columns count, which `pragma_table_info` leaves out. */
export const UNEXPECTED_COLUMNS_SQL = `SELECT m.name AS "table", p.name AS "column"
FROM sqlite_master m, pragma_table_xinfo(m.name) p
WHERE m.type = 'table' AND m.name = ?1 COLLATE NOCASE
  AND lower(p.name) NOT IN (SELECT lower(value) FROM json_each(?2))
ORDER BY p.cid`;

export interface UnexpectedColumn {
  readonly table: string;
  readonly column: string;
}

const PLAIN_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_$]*$/;

/** A name as SQL writes it: as it is when it is a plain identifier, otherwise quoted, as PostgreSQL's `pg_identify_object` names objects. */
function identifier(name: string): string {
  return PLAIN_IDENTIFIER.test(name) ? name : `"${name.replaceAll('"', '""')}"`;
}

function listed(items: readonly string[]): string {
  if (items.length === 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/** The views and triggers as the failure's meta lists them, each name as SQL writes it. */
export function dependentObjects(dependents: readonly BlockingObject[]): readonly BlockingObject[] {
  return dependents.map(({ kind, name }) => ({ kind, name: identifier(name) }));
}

export function dependentsSummary(table: string, dependents: readonly BlockingObject[]): string {
  const named = listed(dependentObjects(dependents).map(({ kind, name }) => `${kind} ${name}`));
  return `Table "${table}" cannot be dropped while ${named} ${dependents.length === 1 ? 'depends' : 'depend'} on it.`;
}

export function nameTakenSummary(table: string, objects: readonly BlockingObject[]): string {
  const named = listed(dependentObjects(objects).map(({ kind, name }) => `${kind} ${name}`));
  return `Table "${table}" cannot be created while ${named} ${objects.length === 1 ? 'has' : 'have'} its name.`;
}

export function unexpectedColumnsSummary(columns: readonly UnexpectedColumn[]): string {
  const noun = columns.length === 1 ? 'column' : 'columns';
  return `Table "${columns[0]?.table ?? ''}" has ${noun} ${listed(columns.map(({ column }) => identifier(column)))}, which Prisma did not create and does not keep.`;
}

export function unexpectedColumnObjects(
  columns: readonly UnexpectedColumn[],
): readonly BlockingObject[] {
  return columns.map(({ table, column }) => ({
    kind: 'table column',
    name: `${identifier(table)}.${identifier(column)}`,
  }));
}
