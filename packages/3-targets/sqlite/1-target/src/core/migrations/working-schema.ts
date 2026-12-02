import type { SchemaNodeRef } from '@internal/framework-components/control';
import { namingOf, namingOfLiveName } from '@internal/sql-schema-ir/naming';
import {
  PrimaryKey,
  RelationalSchemaNodeKind,
  SqlCheckConstraintIR,
  SqlForeignKeyIR,
  SqlIndexIR,
  SqlSchemaIR,
  SqlTableIR,
  SqlUniqueIR,
} from '@internal/sql-schema-ir/types';
import { ifDefined } from '@internal/utils/defined';
import { withSqliteDependentColumnsRenamed } from '../../contract-free/table-dependents';
import {
  DropColumnCall,
  DropIndexCall,
  type IndexReplacement,
  RecreateTableCall,
  RenameColumnCall,
  type RenameTableCall,
} from './op-factory-call';

export interface SqliteTableRename {
  readonly from: string;
  readonly to: string;
}

type RefRewrite = (ref: SchemaNodeRef) => SchemaNodeRef;

function rewriteRefs(
  refs: readonly SchemaNodeRef[] | undefined,
  rewrite: RefRewrite,
): readonly SchemaNodeRef[] | undefined {
  return refs?.map(rewrite);
}

/**
 * Rewrites the step of `kind` and `id` in a ref that runs through the given table, and the table
 * step itself when `kind` is the table kind.
 */
function stepRewrite(tableName: string, kind: string, fromId: string, toId: string): RefRewrite {
  return (ref) => {
    const tableStep = ref[1];
    if (tableStep?.nodeKind !== RelationalSchemaNodeKind.table || tableStep.id !== tableName) {
      return ref;
    }
    return ref.map((step, index) =>
      index >= 1 && step.nodeKind === kind && step.id === fromId
        ? { nodeKind: kind, id: toId }
        : step,
    );
  };
}

type ColumnMap = (column: string) => string;

/**
 * An index whose definition carries SQL text, an expression or a predicate, keeps its columns as
 * they are: a column named inside the text cannot be renamed here, so the diff plans the index.
 */
function withIndex(
  index: SqlIndexIR,
  name: string,
  rewrite: RefRewrite,
  columnName: ColumnMap,
): SqlIndexIR {
  const columnsFollow = index.expression === undefined && index.where === undefined;
  const base = {
    naming: name === index.name ? namingOf(index.name, index.prefix) : namingOfLiveName(name),
    where: index.where,
    unique: index.unique,
    partial: index.partial,
    type: index.type,
    options: index.options,
    annotations: index.annotations,
    dependsOn: rewriteRefs(index.dependsOn, rewrite),
  };
  return new SqlIndexIR(
    index.expression !== undefined
      ? { ...base, expression: index.expression }
      : { ...base, columns: (index.columns ?? []).map(columnsFollow ? columnName : (c) => c) },
  );
}

/**
 * How one table is rebuilt: its name and its columns' names, where its foreign keys point, and its
 * index names.
 */
interface TableEdit {
  readonly name: string;
  readonly columnName: ColumnMap;
  readonly referencedTable: (fk: SqlForeignKeyIR) => string;
  readonly referencedColumns: (fk: SqlForeignKeyIR) => readonly string[];
  readonly indexName: (index: SqlIndexIR) => string;
}

function rebuildTable(table: SqlTableIR, edit: TableEdit, rewrite: RefRewrite): SqlTableIR {
  const { primaryKey } = table;
  const { columnName } = edit;
  return new SqlTableIR({
    name: edit.name,
    columns: Object.fromEntries(
      Object.values(table.columns).map((column) => {
        const name = columnName(column.name);
        return [name, name === column.name ? column : column.withName(name)];
      }),
    ),
    ...ifDefined(
      'primaryKey',
      primaryKey === undefined
        ? undefined
        : new PrimaryKey({
            columns: primaryKey.columns.map(columnName),
            ...ifDefined('name', primaryKey.name),
            ...ifDefined('dependsOn', rewriteRefs(primaryKey.dependsOn, rewrite)),
          }),
    ),
    uniques: table.uniques.map(
      (unique) =>
        new SqlUniqueIR({
          columns: unique.columns.map(columnName),
          ...ifDefined('name', unique.name),
          ...ifDefined('annotations', unique.annotations),
          ...ifDefined('dependsOn', rewriteRefs(unique.dependsOn, rewrite)),
        }),
    ),
    foreignKeys: table.foreignKeys.map(
      (fk) =>
        new SqlForeignKeyIR({
          columns: fk.columns.map(columnName),
          referencedTable: edit.referencedTable(fk),
          referencedColumns: edit.referencedColumns(fk),
          ...ifDefined('referencedSchema', fk.referencedSchema),
          ...ifDefined('name', fk.name),
          ...ifDefined('onDelete', fk.onDelete),
          ...ifDefined('onUpdate', fk.onUpdate),
          ...ifDefined('annotations', fk.annotations),
          ...ifDefined('resolvedReferencedNamespace', fk.resolvedReferencedNamespace),
          ...ifDefined('dependsOn', rewriteRefs(fk.dependsOn, rewrite)),
        }),
    ),
    indexes: table.indexes.map((index) =>
      withIndex(index, edit.indexName(index), rewrite, columnName),
    ),
    ...ifDefined(
      'checks',
      table.checks?.map(
        (check) =>
          new SqlCheckConstraintIR({
            naming: namingOf(check.name, check.prefix),
            expression: check.expression,
            dependsOn: rewriteRefs(check.dependsOn, rewrite),
          }),
      ),
    ),
    ...ifDefined('annotations', withSqliteDependentColumnsRenamed(table.annotations, columnName)),
  });
}

/** Rebuilds every table: `editFor` returns the edit for a table, or `undefined` to keep it. */
function mapTables(
  schema: SqlSchemaIR,
  rewrite: RefRewrite,
  editFor: (table: SqlTableIR) => Partial<TableEdit> | undefined,
): SqlSchemaIR {
  return new SqlSchemaIR({
    tables: Object.fromEntries(
      Object.values(schema.tables).map((table) => {
        const rebuilt = rebuildTable(
          table,
          {
            name: table.name,
            columnName: (column) => column,
            referencedTable: (fk) => fk.referencedTable,
            referencedColumns: (fk) => fk.referencedColumns,
            indexName: (index) => index.name,
            ...editFor(table),
          },
          rewrite,
        );
        return [rebuilt.name, rebuilt];
      }),
    ),
    ...ifDefined('annotations', schema.annotations),
  });
}

/**
 * The schema with one table under its new name. Foreign keys anywhere that reference the table
 * follow it, and every dependency that names it moves with it. Object names do not change. An
 * unnamed primary key, unique constraint or foreign key stays unnamed: SQLite gives such a
 * constraint no name, so an introspected schema has none either, and the planner never renames
 * one.
 */
export function renameTableInSqliteSchema(
  schema: SqlSchemaIR,
  rename: SqliteTableRename,
): SqlSchemaIR {
  const { from, to } = rename;
  const rewrite = stepRewrite(from, RelationalSchemaNodeKind.table, from, to);
  return mapTables(schema, rewrite, (table) => ({
    ...(table.name === from ? { name: to } : {}),
    referencedTable: (fk) => (fk.referencedTable === from ? to : fk.referencedTable),
  }));
}

export interface SqliteColumnRename {
  readonly table: string;
  readonly from: string;
  readonly to: string;
}

/**
 * The schema with one column under its new name. The table's primary key, unique constraints,
 * foreign keys and plain column indexes name it under the new name, foreign keys anywhere that
 * reference it follow it, and every dependency that names it moves with it. An index with an
 * expression or a predicate keeps its SQL text, and index names do not change, as in SQLite.
 */
export function renameColumnInSqliteSchema(
  schema: SqlSchemaIR,
  rename: SqliteColumnRename,
): SqlSchemaIR {
  const { table: tableName, from, to } = rename;
  const rewrite = stepRewrite(
    tableName,
    RelationalSchemaNodeKind.column,
    `column:${from}`,
    `column:${to}`,
  );
  const renamed = (column: string) => (column === from ? to : column);
  return mapTables(schema, rewrite, (table) => ({
    ...(table.name === tableName ? { columnName: renamed } : {}),
    referencedColumns: (fk) =>
      fk.referencedTable === tableName ? fk.referencedColumns.map(renamed) : fk.referencedColumns,
  }));
}

export interface SqliteColumnDrop {
  readonly table: string;
  readonly column: string;
}

/**
 * Whether `column` of `table` is named by its primary key, a unique constraint, a foreign key or an
 * index, or by a check or index that depends on it: SQLite cannot drop such a column in place.
 */
export function columnIsReferenced(table: SqlTableIR, column: string): boolean {
  return [
    ...(table.primaryKey === undefined ? [] : [table.primaryKey]),
    ...table.uniques,
    ...table.foreignKeys,
    ...table.indexes,
    ...(table.checks ?? []),
  ].some((node) => involvesColumn(table.name, column, node));
}

function involvesColumn(
  tableName: string,
  column: string,
  node: {
    readonly columns?: readonly string[] | undefined;
    readonly dependsOn?: readonly SchemaNodeRef[] | undefined;
  },
): boolean {
  const columnId = `column:${column}`;
  return (
    (node.columns ?? []).includes(column) ||
    (node.dependsOn ?? []).some(
      (ref) =>
        ref[1]?.id === tableName &&
        ref.some(
          (step) => step.nodeKind === RelationalSchemaNodeKind.column && step.id === columnId,
        ),
    )
  );
}

/**
 * The table without one column, and without each primary key, unique constraint, foreign key,
 * index and check that names it or depends on it.
 */
export function tableWithoutColumn(table: SqlTableIR, column: string): SqlTableIR {
  const kept = <TNode extends Parameters<typeof involvesColumn>[2]>(nodes: readonly TNode[]) =>
    nodes.filter((node) => !involvesColumn(table.name, column, node));
  return new SqlTableIR({
    name: table.name,
    columns: Object.fromEntries(Object.entries(table.columns).filter(([name]) => name !== column)),
    ...ifDefined(
      'primaryKey',
      table.primaryKey === undefined || involvesColumn(table.name, column, table.primaryKey)
        ? undefined
        : table.primaryKey,
    ),
    uniques: kept(table.uniques),
    foreignKeys: kept(table.foreignKeys),
    indexes: kept(table.indexes),
    ...ifDefined('checks', table.checks === undefined ? undefined : kept(table.checks)),
    ...ifDefined('annotations', table.annotations),
  });
}

/** The schema with one table's column dropped, as `tableWithoutColumn` drops it. */
export function dropColumnInSqliteSchema(
  schema: SqlSchemaIR,
  dropped: SqliteColumnDrop,
): SqlSchemaIR {
  return new SqlSchemaIR({
    tables: Object.fromEntries(
      Object.values(schema.tables).map((table) => [
        table.name,
        table.name === dropped.table ? tableWithoutColumn(table, dropped.column) : table,
      ]),
    ),
    ...ifDefined('annotations', schema.annotations),
  });
}

/** `schema` with only the indexes of `tableName` named in `names`, as a rebuild that creates only those leaves it. */
function keepOnlyIndexes(
  schema: SqlSchemaIR,
  tableName: string,
  names: ReadonlySet<string>,
): SqlSchemaIR {
  return new SqlSchemaIR({
    tables: Object.fromEntries(
      Object.values(schema.tables).map((table) => [
        table.name,
        table.name === tableName
          ? new SqlTableIR({
              name: table.name,
              columns: table.columns,
              ...ifDefined('primaryKey', table.primaryKey),
              uniques: table.uniques,
              foreignKeys: table.foreignKeys,
              indexes: table.indexes.filter(({ name }) => names.has(name)),
              ...ifDefined('checks', table.checks),
              ...ifDefined('annotations', table.annotations),
            })
          : table,
      ]),
    ),
    ...ifDefined('annotations', schema.annotations),
  });
}

function replaceIndex(schema: SqlSchemaIR, replacement: IndexReplacement): SqlSchemaIR {
  const { tableName, indexName: oldIndexName } = replacement.drop;
  const newIndexName = replacement.create.indexName;
  const rewrite = stepRewrite(
    tableName,
    RelationalSchemaNodeKind.index,
    `index:${oldIndexName}`,
    `index:${newIndexName}`,
  );
  return mapTables(schema, rewrite, (table) =>
    table.name === tableName
      ? { indexName: (index) => (index.name === oldIndexName ? newIndexName : index.name) }
      : undefined,
  );
}

/**
 * The schema a migration's renames have produced so far. The planner starts it from the schema it
 * plans from, a hand-written migration from its start contract; each rename call is computed
 * against `current` and then applied, so a later call sees the effect of an earlier one. An index
 * the rename replaces is applied as a rename of the index node, so it keeps its definition.
 */
export interface WorkingSchema {
  readonly current: SqlSchemaIR;
  apply(call: WorkingSchemaCall): void;
}

/**
 * A call the working schema applies: a rename, a drop of one column, in place or by a rebuild of its
 * table that leaves it out, or a drop of an index the rebuild cannot create again.
 */
export type WorkingSchemaCall =
  | RenameTableCall
  | RenameColumnCall
  | DropColumnCall
  | DropIndexCall
  | RecreateTableCall;

/** The working schema of a plan or a migration, starting from `initial`. */
export function createWorkingSchema(initial: SqlSchemaIR): WorkingSchema {
  return new WorkingSchemaImpl(initial);
}

class WorkingSchemaImpl implements WorkingSchema {
  #current: SqlSchemaIR;

  constructor(initial: SqlSchemaIR) {
    this.#current = initial;
  }

  get current(): SqlSchemaIR {
    return this.#current;
  }

  apply(call: WorkingSchemaCall): void {
    if (call instanceof DropIndexCall) {
      const table = this.#current.tables[call.tableName];
      this.#current = keepOnlyIndexes(
        this.#current,
        call.tableName,
        new Set(
          (table?.indexes ?? []).map(({ name }) => name).filter((name) => name !== call.indexName),
        ),
      );
      return;
    }
    if (call instanceof DropColumnCall) {
      this.#current = dropColumnInSqliteSchema(this.#current, {
        table: call.tableName,
        column: call.columnName,
      });
      return;
    }
    if (call instanceof RecreateTableCall) {
      const kept = new Set(call.contractTable.columns.map(({ name }) => name));
      const withoutColumns = call.schemaColumnNames
        .filter((column) => !kept.has(column))
        .reduce(
          (schema, column) => dropColumnInSqliteSchema(schema, { table: call.tableName, column }),
          this.#current,
        );
      this.#current = keepOnlyIndexes(
        withoutColumns,
        call.tableName,
        new Set(call.indexes.map(({ name }) => name)),
      );
      return;
    }
    const renamed =
      call instanceof RenameColumnCall
        ? renameColumnInSqliteSchema(this.#current, {
            table: call.tableName,
            from: call.oldColumnName,
            to: call.columnName,
          })
        : renameTableInSqliteSchema(this.#current, {
            from: call.oldTableName,
            to: call.tableName,
          });
    this.#current = call.indexReplacements.reduce(replaceIndex, renamed);
  }
}
