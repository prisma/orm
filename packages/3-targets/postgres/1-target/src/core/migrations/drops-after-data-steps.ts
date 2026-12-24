import type { SqlPlannerConflict } from '@internal/family-sql/control';
import { indexColumnName } from '@internal/sql-schema-ir/naming';
import { InvariantError } from '@internal/utils/invariant-error';
import { defaultPrimaryKeyName, defaultUniqueName } from '../default-constraint-names';
import { ownEntry } from '../own-entry';
import type { PostgresDatabaseSchemaNode } from '../schema-ir/postgres-database-schema-node';
import type { PostgresTableSchemaNode } from '../schema-ir/postgres-table-schema-node';
import {
  AlterColumnTypeCall,
  CreateTableCall,
  DataTransformCall,
  DropColumnCall,
  DropConstraintCall,
  DropExtensionCall,
  DropIndexCall,
  DropNativeEnumTypeCall,
  DropSchemaCall,
  DropTableCall,
  type PostgresOpFactoryCall,
} from './op-factory-call';
import { type ForeignKeyAt, foreignKeyName, foreignKeysOf } from './primary-key-change';

type DataDropCall = DropColumnCall | DropTableCall;

/** A drop of a column or table, or of a type, extension or schema, which can only go once nothing uses it. */
type WaitingDropCall = DataDropCall | DropNativeEnumTypeCall | DropExtensionCall | DropSchemaCall;

export interface DropPlacement {
  /** Foreign keys of dropped tables that an earlier step needs gone, dropped on their own. */
  readonly foreignKeyDrops: readonly DropConstraintCall[];
  /** Drops that go before the data steps, because a new table takes one of their names. */
  readonly before: readonly WaitingDropCall[];
  /** Drops that wait until the data steps have run. */
  readonly after: readonly WaitingDropCall[];
}

function isDataDrop(call: PostgresOpFactoryCall): call is DataDropCall {
  return call instanceof DropColumnCall || call instanceof DropTableCall;
}

function isWaitingDrop(call: PostgresOpFactoryCall): call is WaitingDropCall {
  return (
    isDataDrop(call) ||
    call instanceof DropNativeEnumTypeCall ||
    call instanceof DropExtensionCall ||
    call instanceof DropSchemaCall
  );
}

/** Whether the user writes a query or an expression in the call that can read a column or table the plan drops. */
export function isDataStep(call: PostgresOpFactoryCall): boolean {
  return (
    call instanceof DataTransformCall ||
    (call instanceof AlterColumnTypeCall && call.using?.kind === 'placeholder')
  );
}

interface PlacementInput {
  /** Every call of the plan, in any order. */
  readonly calls: readonly PostgresOpFactoryCall[];
  readonly startTree: PostgresDatabaseSchemaNode;
  readonly endTree: PostgresDatabaseSchemaNode;
  /** The name calls use for a schema of the trees. */
  readonly callSchemaName: (ddlSchemaName: string) => string;
}

function nameKey(...names: readonly string[]): string {
  return JSON.stringify(names);
}

function columnsKey(schemaName: string, tableName: string, columns: readonly string[]): string {
  return nameKey(schemaName, tableName, ...[...columns].sort());
}

function primaryKeyName(table: PostgresTableSchemaNode): readonly string[] {
  return table.primaryKey === undefined
    ? []
    : [table.primaryKey.name ?? defaultPrimaryKeyName(table.name)];
}

/** The names a table takes in its schema: its own, and those of the indexes behind its keys. */
function relationNames(table: PostgresTableSchemaNode): readonly string[] {
  return [
    table.name,
    ...primaryKeyName(table),
    ...table.uniques.map(({ name, columns }) => name ?? defaultUniqueName(table.name, columns)),
    ...table.indexes.map(({ name }) => name),
  ];
}

function tableFinder(tree: PostgresDatabaseSchemaNode, callSchemaName: (name: string) => string) {
  const namespaces = Object.values(tree.namespaces);
  return (schemaName: string, tableName: string): PostgresTableSchemaNode => {
    const table = ownEntry(
      namespaces.find((namespace) => callSchemaName(namespace.schemaName) === schemaName)?.tables,
      tableName,
    );
    if (table === undefined) {
      throw new InvariantError(`No table "${schemaName}"."${tableName}" in the planned schema`);
    }
    return table;
  };
}

/**
 * Places the plan's drops around the steps the user fills in, which may read what is dropped. A dropped type, extension or schema waits with the columns and tables that use it.
 *
 * A drop comes after the steps unless a table the plan creates takes the name of the dropped table, of one of its indexes, or of a dropped enum type: tables are created before the data steps, since those may write to them. Nothing else needs a drop first. The differ pairs columns by name, so no added column takes a dropped one's name, and renames run before every drop.
 *
 * A foreign key of a table that stays longer would block a step it used to follow: the drop of the unique constraint or index it references, the conversion of a column it references, or the early drop of the table it references. Such a foreign key is dropped on its own. `primaryKeyChangeStrategy` already does so for a primary key.
 */
export function placeDrops(input: PlacementInput): DropPlacement {
  const { calls, callSchemaName } = input;
  const drops = calls.filter(isWaitingDrop);
  const startTable = tableFinder(input.startTree, callSchemaName);
  const endTable = tableFinder(input.endTree, callSchemaName);

  const takenNames = new Set(
    calls
      .filter((call) => call instanceof CreateTableCall)
      .flatMap(({ schemaName, tableName }) =>
        [tableName, ...primaryKeyName(endTable(schemaName, tableName))].map((name) =>
          nameKey(schemaName, name),
        ),
      ),
  );
  const takesTypeName = (call: PostgresOpFactoryCall) =>
    call instanceof DropNativeEnumTypeCall &&
    takenNames.has(nameKey(call.schemaName, call.typeName));
  const typeNameTaken = calls.some(takesTypeName);
  const goesFirst = (call: WaitingDropCall) =>
    takesTypeName(call) ||
    (isDataDrop(call) && typeNameTaken) ||
    (call instanceof DropTableCall &&
      relationNames(startTable(call.schemaName, call.tableName)).some((name) =>
        takenNames.has(nameKey(call.schemaName, name)),
      ));
  const before = drops.filter(goesFirst);
  const after = drops.filter((call) => !goesFirst(call));

  const tableKeys = (dropped: readonly WaitingDropCall[]) =>
    new Set(
      dropped
        .filter((call) => call instanceof DropTableCall)
        .map(({ schemaName, tableName }) => nameKey(schemaName, tableName)),
    );
  const droppedFirst = tableKeys(before);
  const droppedLater = tableKeys(after);
  const droppedKeys = new Set(
    calls.flatMap((call) => {
      if (call instanceof DropConstraintCall && call.kind === 'unique') {
        const table = startTable(call.schemaName, call.tableName);
        return table.uniques
          .filter(
            ({ name, columns }) =>
              (name ?? defaultUniqueName(table.name, columns)) === call.constraintName,
          )
          .map(({ columns }) => columnsKey(call.schemaName, call.tableName, columns));
      }
      if (call instanceof DropIndexCall) {
        return startTable(call.schemaName, call.tableName)
          .indexes.filter(({ name, unique }) => unique && name === call.indexName)
          .map(({ columns }) =>
            columnsKey(call.schemaName, call.tableName, (columns ?? []).map(indexColumnName)),
          );
      }
      return [];
    }),
  );
  const convertedColumns = new Set(
    calls
      .filter((call) => call instanceof AlterColumnTypeCall)
      .map(({ schemaName, tableName, columnName }) => nameKey(schemaName, tableName, columnName)),
  );
  const alreadyDropped = new Set(
    calls
      .filter((call) => call instanceof DropConstraintCall)
      .map((call) => nameKey(call.schemaName, call.tableName, call.constraintName)),
  );
  const blocksEarlierStep = ({ ddlSchemaName, foreignKey }: ForeignKeyAt) => {
    const schemaName = callSchemaName(foreignKey.resolvedReferencedNamespace ?? ddlSchemaName);
    const { referencedTable, referencedColumns } = foreignKey;
    return (
      droppedFirst.has(nameKey(schemaName, referencedTable)) ||
      droppedKeys.has(columnsKey(schemaName, referencedTable, referencedColumns)) ||
      referencedColumns.some((column) =>
        convertedColumns.has(nameKey(schemaName, referencedTable, column)),
      )
    );
  };
  const foreignKeyDrops = foreignKeysOf(input.startTree)
    .filter((at) => {
      const schemaName = callSchemaName(at.ddlSchemaName);
      return (
        droppedLater.has(nameKey(schemaName, at.tableName)) &&
        !alreadyDropped.has(nameKey(schemaName, at.tableName, foreignKeyName(at))) &&
        blocksEarlierStep(at)
      );
    })
    .map(
      (at) =>
        new DropConstraintCall(
          callSchemaName(at.ddlSchemaName),
          at.tableName,
          foreignKeyName(at),
          'foreignKey',
        ),
    );
  return { foreignKeyDrops, before, after };
}

function named(drops: readonly DataDropCall[]): string {
  return drops
    .map((call) =>
      call instanceof DropColumnCall
        ? `column "${call.columnName}" of "${call.tableName}"`
        : `table "${call.tableName}"`,
    )
    .join(', ');
}

/**
 * What the plan says about its drops when it has a backfill step, whose value usually comes from another column or table. A conversion reads its own column, so it needs no notice.
 */
export function dropNotices(
  calls: readonly PostgresOpFactoryCall[],
  placement: DropPlacement,
): readonly SqlPlannerConflict[] {
  const before = placement.before.filter(isDataDrop);
  const after = placement.after.filter(isDataDrop);
  const steps = calls.filter((call) => call instanceof DataTransformCall).length;
  if (steps === 0) return [];
  const step = steps === 1 ? 'step' : 'steps';
  const each = steps === 1 ? 'the step' : 'the steps';
  return [
    ...(before.length === 0
      ? []
      : [
          {
            kind: 'MIGRATION.DROP_BEFORE_DATA_STEP' as const,
            summary: `This plan drops ${named(before)} before the ${step} you fill in, so ${each} cannot read it.`,
            why: 'A new table takes a name the drop frees. If the new values come from what is dropped, use two migrations: keep it in the contract and add and fill the new field in this one, then drop it and create the new table in a later one.',
          },
        ]),
    ...(after.length === 0
      ? []
      : [
          {
            kind: 'MIGRATION.DROP_AFTER_DATA_STEP' as const,
            summary: `This plan drops ${named(after)} after the ${step} you fill in.`,
            why: 'If the new values come from what is dropped, prefer two migrations: add and fill the new field in this one, and drop the old data in a later one, once no running version of the app uses it. In this migration only raw SQL can read it, because the query builder knows only the end contract.',
          },
        ]),
  ];
}
