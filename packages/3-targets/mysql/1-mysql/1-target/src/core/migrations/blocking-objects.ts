import type { SqlMigrationPlanOperationStep } from '@internal/family-sql/control';
import type { BlockingObject } from '@internal/framework-components/control';
import { type } from 'arktype';

/** What a step's `meta.tableDependents` holds in an `ops.json`: the table whose views, triggers, routines, events and foreign keys the runner names when the step fails. */
export const TableDependentsJson = type({ '+': 'reject', table: 'string' });

/** What a step's `meta.tableHoldsOnlyColumns` holds in an `ops.json`: the table and the only columns it may have, whose other columns the runner names when the step fails. */
export const TableHoldsOnlyColumnsJson = type({
  '+': 'reject',
  table: 'string',
  columns: 'string[]',
});

/** What a step's `meta.tableNameTaken` holds in an `ops.json`: the name of one of Prisma's tables, whose view or other object of that name the runner names when the step fails. */
export const TableNameTakenJson = type({ '+': 'reject', table: 'string' });

/** What a step's `meta.constraintNameTaken` holds in an `ops.json`: a constraint Prisma gives `table`, whose name MySQL keeps for the whole database, and the runner names the other tables that have a constraint of that name when the step fails. */
export const ConstraintNameTakenJson = type({
  '+': 'reject',
  constraint: 'string',
  table: 'string',
});

const ConstraintNameTakenMeta = type({ constraintNameTaken: ConstraintNameTakenJson });

export function constraintNameTakenOf(
  step: SqlMigrationPlanOperationStep,
): typeof ConstraintNameTakenJson.infer | undefined {
  const meta = ConstraintNameTakenMeta(step.meta ?? {});
  return meta instanceof type.errors ? undefined : meta.constraintNameTaken;
}

/** The tables of this database other than `?2` that have a check constraint named `?1`. MySQL keeps check constraint names apart from the names of other constraints. */
export const CONSTRAINT_NAME_TAKEN_SQL = `SELECT 'table' AS kind, TABLE_NAME AS name FROM information_schema.TABLE_CONSTRAINTS
WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_TYPE = 'CHECK' AND CONSTRAINT_NAME = ? AND TABLE_NAME <> ?
ORDER BY name`;

export function constraintNameTakenSummary(
  table: string,
  constraint: string,
  holders: readonly BlockingObject[],
): string {
  const named = listed(blockingObjects(holders).map(({ kind, name }) => `${kind} ${name}`));
  return `Table "${table}" cannot be created while ${named} ${holders.length === 1 ? 'has' : 'have'} a check constraint named ${identifier(constraint)}.`;
}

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

/** A regular expression that finds `table` in an object's SQL where the name stands alone, between characters that cannot be part of a name, in lower case. */
export function standaloneNamePattern(table: string): string {
  return `(^|[^a-z0-9_$])${table.toLowerCase()}([^a-z0-9_$]|$)`;
}

/**
 * The views, triggers, routines and scheduled events of this database that name the table where the name stands alone, the triggers on it, and the tables of any database whose foreign keys reference it, as the first migration of the `_prisma` space finds them, with their kind and name. Its parameters are {@link tableDependentsParams}.
 */
export const TABLE_DEPENDENTS_SQL = `SELECT kind, name FROM (
  SELECT 'view' AS kind, CASE WHEN TABLE_SCHEMA = DATABASE() THEN TABLE_NAME ELSE CONCAT(TABLE_SCHEMA, '.', TABLE_NAME) END AS name
  FROM information_schema.VIEWS
  WHERE (TABLE_SCHEMA = DATABASE() AND (VIEW_DEFINITION = '' OR LOWER(VIEW_DEFINITION) REGEXP ?))
    OR (TABLE_SCHEMA <> DATABASE() AND LOCATE(CONCAT('\`', LOWER(DATABASE()), '\`.\`', ?, '\`'), LOWER(VIEW_DEFINITION)) > 0)
  UNION
  SELECT 'trigger', TRIGGER_NAME FROM information_schema.TRIGGERS
  WHERE TRIGGER_SCHEMA = DATABASE() AND (EVENT_OBJECT_TABLE = ? OR LOWER(ACTION_STATEMENT) REGEXP ?)
  UNION
  SELECT LOWER(ROUTINE_TYPE), ROUTINE_NAME FROM information_schema.ROUTINES
  WHERE ROUTINE_SCHEMA = DATABASE() AND (ROUTINE_DEFINITION IS NULL OR LOWER(ROUTINE_DEFINITION) REGEXP ?)
  UNION
  SELECT 'event', EVENT_NAME FROM information_schema.EVENTS
  WHERE EVENT_SCHEMA = DATABASE() AND LOWER(EVENT_DEFINITION) REGEXP ?
  UNION
  SELECT 'check constraint', CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_TYPE = 'CHECK'
  UNION
  SELECT 'table', CASE WHEN TABLE_SCHEMA = DATABASE() THEN TABLE_NAME ELSE CONCAT(TABLE_SCHEMA, '.', TABLE_NAME) END
  FROM information_schema.KEY_COLUMN_USAGE
  WHERE REFERENCED_TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME = ?
    AND NOT (TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?)
) dependents
ORDER BY kind, name`;

export function tableDependentsParams(table: string): readonly string[] {
  const pattern = standaloneNamePattern(table);
  return [pattern, table.toLowerCase(), table, pattern, pattern, pattern, table, table, table];
}

/** The objects other than a base table named `?`, such as a view, which MySQL gives names from the same set as tables. */
export const NAME_TAKEN_SQL = `SELECT LOWER(TABLE_TYPE) AS kind, TABLE_NAME AS name FROM information_schema.TABLES
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND TABLE_TYPE <> 'BASE TABLE'
ORDER BY kind, name`;

/** The columns of table `?` other than those named after it, compared without regard to letter case. Generated and invisible columns count. */
export function unexpectedColumnsSql(columns: readonly string[]): string {
  return `SELECT TABLE_NAME AS \`table\`, COLUMN_NAME AS \`column\` FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
  AND LOWER(COLUMN_NAME) NOT IN (${columns.map(() => '?').join(', ')})
ORDER BY ORDINAL_POSITION`;
}

export interface UnexpectedColumn {
  readonly table: string;
  readonly column: string;
}

function identifier(name: string): string {
  return `\`${name.replaceAll('`', '``')}\``;
}

function listed(items: readonly string[]): string {
  if (items.length === 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/** The objects as the failure's meta lists them, each name as SQL writes it. */
export function blockingObjects(objects: readonly BlockingObject[]): readonly BlockingObject[] {
  return objects.map(({ kind, name }) => ({ kind, name: identifier(name) }));
}

/** Each table that cannot be dropped, with what depends on it, in one sentence. */
export function dependentsSummary(
  dependents: readonly { readonly table: string; readonly objects: readonly BlockingObject[] }[],
): string {
  const clauses = dependents.map(({ table, objects }, index) => {
    const named = listed(blockingObjects(objects).map(({ kind, name }) => `${kind} ${name}`));
    return `${index === 0 ? 'Table' : 'table'} "${table}" cannot be dropped while ${named} ${objects.length === 1 ? 'depends' : 'depend'} on it`;
  });
  return `${clauses.join(', and ')}.`;
}

export function nameTakenSummary(table: string, objects: readonly BlockingObject[]): string {
  const named = listed(blockingObjects(objects).map(({ kind, name }) => `${kind} ${name}`));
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
