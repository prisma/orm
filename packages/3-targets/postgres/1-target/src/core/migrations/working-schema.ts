import type { SchemaNodeRef } from '@internal/framework-components/control';
import { namingOf, namingOfLiveName, type SqlObjectNaming } from '@internal/sql-schema-ir/naming';
import {
  PrimaryKey,
  RelationalSchemaNodeKind,
  SqlCheckConstraintIR,
  SqlForeignKeyIR,
  SqlIndexIR,
  SqlUniqueIR,
} from '@internal/sql-schema-ir/types';
import { ifDefined } from '@internal/utils/defined';
import {
  defaultForeignKeyName,
  defaultPrimaryKeyName,
  defaultUniqueName,
} from '../default-constraint-names';
import { PostgresDatabaseSchemaNode } from '../schema-ir/postgres-database-schema-node';
import { PostgresNamespaceSchemaNode } from '../schema-ir/postgres-namespace-schema-node';
import { PostgresPolicySchemaNode } from '../schema-ir/postgres-policy-schema-node';
import {
  type PostgresColumnDependent,
  PostgresTableSchemaNode,
} from '../schema-ir/postgres-table-schema-node';
import { PostgresSchemaNodeKind } from '../schema-ir/schema-node-kinds';
import { sqlMentionsColumn } from './column-mentions';
import {
  CreateSchemaCall,
  DropCheckConstraintCall,
  DropColumnCall,
  DropIndexCall,
  DropPostgresRlsPolicyCall,
  RenameColumnCall,
  RenameConstraintCall,
  RenameIndexCall,
  type RenamePostgresRlsPolicyCall,
  RenameSchemaCall,
  RenameTableCall,
  SetTableSchemaCall,
} from './op-factory-call';
import { ddlSchemaOfCallSchema } from './resolve-ddl-schema';

/**
 * A table rename inside one live schema: `schemaName` is the DDL schema name, never the unbound
 * sentinel.
 */
export interface SchemaTableRename {
  readonly schemaName: string;
  readonly from: string;
  readonly to: string;
}

export type WorkingSchemaCall =
  | CreateSchemaCall
  | DropCheckConstraintCall
  | DropIndexCall
  | DropPostgresRlsPolicyCall
  | DropColumnCall
  | RenameSchemaCall
  | SetTableSchemaCall
  | RenameTableCall
  | RenameColumnCall
  | RenameConstraintCall
  | RenameIndexCall
  | RenamePostgresRlsPolicyCall;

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
function stepRewrite(
  schemaName: string,
  tableName: string,
  kind: string,
  fromId: string,
  toId: string,
): RefRewrite {
  return (ref) => {
    const namespaceStep = ref[1];
    const tableStep = ref[2];
    if (
      namespaceStep?.nodeKind !== PostgresSchemaNodeKind.namespace ||
      namespaceStep.id !== schemaName ||
      tableStep?.nodeKind !== PostgresSchemaNodeKind.table ||
      tableStep.id !== tableName
    ) {
      return ref;
    }
    return ref.map((step, index) =>
      index >= 2 && step.nodeKind === kind && step.id === fromId
        ? { nodeKind: kind, id: toId }
        : step,
    );
  };
}

type ColumnMap = (column: string) => string;

function withPrimaryKey(
  primaryKey: PrimaryKey,
  name: string | undefined,
  rewrite: RefRewrite,
  columnName: ColumnMap,
): PrimaryKey {
  return new PrimaryKey({
    columns: primaryKey.columns.map(columnName),
    ...ifDefined('name', name),
    ...ifDefined('dependsOn', rewriteRefs(primaryKey.dependsOn, rewrite)),
  });
}

function withUnique(
  unique: SqlUniqueIR,
  name: string | undefined,
  rewrite: RefRewrite,
  columnName: ColumnMap,
): SqlUniqueIR {
  return new SqlUniqueIR({
    columns: unique.columns.map(columnName),
    ...ifDefined('name', name),
    ...ifDefined('annotations', unique.annotations),
    ...ifDefined('dependsOn', rewriteRefs(unique.dependsOn, rewrite)),
  });
}

function withForeignKey(
  fk: SqlForeignKeyIR,
  overrides: {
    readonly name: string | undefined;
    readonly referencedTable: string;
    readonly referencedColumns?: readonly string[];
    readonly referencedSchema?: string;
  },
  rewrite: RefRewrite,
  columnName: ColumnMap,
): SqlForeignKeyIR {
  return new SqlForeignKeyIR({
    columns: fk.columns.map(columnName),
    referencedTable: overrides.referencedTable,
    referencedColumns: overrides.referencedColumns ?? fk.referencedColumns,
    ...ifDefined('referencedSchema', overrides.referencedSchema ?? fk.referencedSchema),
    ...ifDefined('name', overrides.name),
    ...ifDefined('onDelete', fk.onDelete),
    ...ifDefined('onUpdate', fk.onUpdate),
    ...ifDefined('annotations', fk.annotations),
    ...ifDefined(
      'resolvedReferencedNamespace',
      overrides.referencedSchema ?? fk.resolvedReferencedNamespace,
    ),
    ...ifDefined('dependsOn', rewriteRefs(fk.dependsOn, rewrite)),
  });
}

/**
 * An index whose definition carries SQL text, an expression or a predicate, keeps its columns as
 * they are: a column named inside the text cannot be renamed here, so the diff plans the index.
 */
function withIndex(
  index: SqlIndexIR,
  naming: SqlObjectNaming,
  rewrite: RefRewrite,
  columnName: ColumnMap,
): SqlIndexIR {
  const columnsFollow = index.expression === undefined && index.where === undefined;
  const base = {
    naming,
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

function withCheck(
  check: SqlCheckConstraintIR,
  naming: SqlObjectNaming,
  rewrite: RefRewrite,
): SqlCheckConstraintIR {
  return new SqlCheckConstraintIR({
    naming,
    expression: check.expression,
    dependsOn: rewriteRefs(check.dependsOn, rewrite),
  });
}

function withPolicy(
  policy: PostgresPolicySchemaNode,
  overrides: {
    readonly naming: SqlObjectNaming;
    readonly tableName: string;
    readonly namespaceId?: string;
  },
  rewrite: RefRewrite,
): PostgresPolicySchemaNode {
  return new PostgresPolicySchemaNode({
    naming: overrides.naming,
    tableName: overrides.tableName,
    namespaceId: overrides.namespaceId ?? policy.namespaceId,
    operation: policy.operation,
    roles: policy.roles,
    using: policy.using,
    withCheck: policy.withCheck,
    permissive: policy.permissive,
    dependsOn: rewriteRefs(policy.dependsOn, rewrite),
  });
}

/**
 * How one table is rebuilt: each hook returns the replacement node, given the node and the rewrite
 * of its dependencies.
 */
interface TableEdit {
  readonly name: string;
  readonly primaryKeyName: (primaryKey: PrimaryKey) => string | undefined;
  readonly uniqueName: (unique: SqlUniqueIR) => string | undefined;
  readonly foreignKey: (fk: SqlForeignKeyIR) => {
    readonly name: string | undefined;
    readonly referencedTable: string;
    readonly referencedColumns?: readonly string[];
    readonly referencedSchema?: string;
  };
  /** The name each of the table's own columns gets. */
  readonly columnName: ColumnMap;
  readonly indexNaming: (index: SqlIndexIR) => SqlObjectNaming;
  readonly checkNaming: (check: SqlCheckConstraintIR) => SqlObjectNaming;
  readonly policy: (policy: PostgresPolicySchemaNode) => {
    readonly naming: SqlObjectNaming;
    readonly tableName: string;
    readonly namespaceId?: string;
  };
}

function unchangedEdit(table: PostgresTableSchemaNode): TableEdit {
  return {
    name: table.name,
    primaryKeyName: (primaryKey) => primaryKey.name,
    uniqueName: (unique) => unique.name,
    foreignKey: (fk) => ({ name: fk.name, referencedTable: fk.referencedTable }),
    columnName: (column) => column,
    indexNaming: (index) => namingOf(index.name, index.prefix),
    checkNaming: (check) => namingOf(check.name, check.prefix),
    policy: (policy) => ({
      naming: namingOf(policy.name, policy.prefix),
      tableName: policy.tableName,
    }),
  };
}

function rebuildTable(
  table: PostgresTableSchemaNode,
  edit: TableEdit,
  rewrite: RefRewrite,
): PostgresTableSchemaNode {
  const { columnName } = edit;
  return new PostgresTableSchemaNode({
    name: edit.name,
    columns: Object.fromEntries(
      Object.values(table.columns).map((column) => {
        const name = columnName(column.name);
        return [name, name === column.name ? column : column.withName(name)];
      }),
    ),
    ...ifDefined(
      'primaryKey',
      table.primaryKey === undefined
        ? undefined
        : withPrimaryKey(
            table.primaryKey,
            edit.primaryKeyName(table.primaryKey),
            rewrite,
            columnName,
          ),
    ),
    uniques: table.uniques.map((unique) =>
      withUnique(unique, edit.uniqueName(unique), rewrite, columnName),
    ),
    foreignKeys: table.foreignKeys.map((fk) =>
      withForeignKey(fk, edit.foreignKey(fk), rewrite, columnName),
    ),
    indexes: table.indexes.map((index) =>
      withIndex(index, edit.indexNaming(index), rewrite, columnName),
    ),
    ...ifDefined(
      'checks',
      table.checks?.map((check) => withCheck(check, edit.checkNaming(check), rewrite)),
    ),
    ...ifDefined('annotations', table.annotations),
    policies: table.policies.map((policy) => withPolicy(policy, edit.policy(policy), rewrite)),
    columnDependents: table.columnDependents.map((dependent) => ({
      ...dependent,
      column: columnName(dependent.column),
    })),
    rlsEnabled: table.rlsEnabled,
  });
}

/**
 * Rebuilds every table of the schema: `editFor` returns the edit for a table, or `undefined` to
 * only rewrite its dependencies.
 */
function mapTables(
  schema: PostgresDatabaseSchemaNode,
  rewrite: RefRewrite,
  editFor: (schemaName: string, table: PostgresTableSchemaNode) => TableEdit | undefined,
): PostgresDatabaseSchemaNode {
  return new PostgresDatabaseSchemaNode({
    namespaces: Object.fromEntries(
      Object.entries(schema.namespaces).map(([key, namespace]) => [
        key,
        new PostgresNamespaceSchemaNode({
          schemaName: namespace.schemaName,
          nativeEnums: namespace.nativeEnums,
          tables: Object.fromEntries(
            Object.values(namespace.tables).map((table) => {
              const edit = editFor(namespace.schemaName, table) ?? unchangedEdit(table);
              const rebuilt = rebuildTable(table, edit, rewrite);
              return [rebuilt.name, rebuilt];
            }),
          ),
        }),
      ]),
    ),
    roles: schema.roles,
    extensions: schema.extensions,
    existingSchemas: schema.existingSchemas,
    serverVersionNumber: schema.serverVersionNumber,
  });
}

/**
 * The schema with one table under its new name. Foreign keys anywhere that reference the table
 * follow it, its policies and every dependency that names it move with it, and row-level security
 * is carried. Constraint, index, check and policy names do not change: a primary key, unique
 * constraint or foreign key whose name was derived from the old table name gets that name spelled
 * out, since it no longer derives from the table it is on.
 */
export function renameTableInPostgresSchema(
  schema: PostgresDatabaseSchemaNode,
  rename: SchemaTableRename,
): PostgresDatabaseSchemaNode {
  const { schemaName, from, to } = rename;
  const rewrite = stepRewrite(schemaName, from, PostgresSchemaNodeKind.table, from, to);
  const referencesRenamed = (ownSchema: string, fk: SqlForeignKeyIR): boolean =>
    (fk.resolvedReferencedNamespace ?? ownSchema) === schemaName && fk.referencedTable === from;
  return mapTables(schema, rewrite, (tableSchema, table) => {
    const unchanged = unchangedEdit(table);
    const followReference = (fk: SqlForeignKeyIR) => ({
      name: fk.name,
      referencedTable: referencesRenamed(tableSchema, fk) ? to : fk.referencedTable,
    });
    if (tableSchema !== schemaName || table.name !== from) {
      return { ...unchanged, foreignKey: followReference };
    }
    return {
      ...unchanged,
      name: to,
      primaryKeyName: (primaryKey) => primaryKey.name ?? defaultPrimaryKeyName(from),
      uniqueName: (unique) => unique.name ?? defaultUniqueName(from, unique.columns),
      foreignKey: (fk) => ({
        ...followReference(fk),
        name: fk.name ?? defaultForeignKeyName(from, fk.columns),
      }),
      policy: (policy) => ({ ...unchanged.policy(policy), tableName: to }),
    };
  });
}

/** A table moving, under its own name, from one live schema to another: both are DDL schema names. */
export interface SchemaTableMove {
  readonly table: string;
  readonly from: string;
  readonly to: string;
}

/**
 * The schema with one table moved to another schema, as `ALTER TABLE … SET SCHEMA` moves it: its
 * constraints, indexes and policies move with it, foreign keys anywhere that reference it follow
 * it, and every dependency that names it moves with it. The destination schema is added when the
 * schema has no node for it.
 */
export function moveTableInPostgresSchema(
  schema: PostgresDatabaseSchemaNode,
  move: SchemaTableMove,
): PostgresDatabaseSchemaNode {
  const { table: tableName, from, to } = move;
  const rewrite: RefRewrite = (ref) => {
    const namespaceStep = ref[1];
    const tableStep = ref[2];
    if (
      namespaceStep?.nodeKind !== PostgresSchemaNodeKind.namespace ||
      namespaceStep.id !== from ||
      tableStep?.nodeKind !== PostgresSchemaNodeKind.table ||
      tableStep.id !== tableName
    ) {
      return ref;
    }
    return ref.map((step, index) => (index === 1 ? { nodeKind: step.nodeKind, id: to } : step));
  };
  const rewritten = mapTables(schema, rewrite, (tableSchema, table) => {
    const unchanged = unchangedEdit(table);
    const isMoved = tableSchema === from && table.name === tableName;
    return {
      ...unchanged,
      policy: (policy) =>
        isMoved ? { ...unchanged.policy(policy), namespaceId: to } : unchanged.policy(policy),
      foreignKey: (fk) => {
        const referencedSchema = fk.resolvedReferencedNamespace ?? tableSchema;
        if (referencedSchema === from && fk.referencedTable === tableName) {
          return { ...unchanged.foreignKey(fk), referencedSchema: to };
        }
        return isMoved && fk.resolvedReferencedNamespace === undefined
          ? { ...unchanged.foreignKey(fk), referencedSchema }
          : unchanged.foreignKey(fk);
      },
    };
  });
  const source = rewritten.namespaces[from];
  const moved = source?.tables[tableName];
  if (source === undefined || moved === undefined) return rewritten;
  const destination = rewritten.namespaces[to];
  return new PostgresDatabaseSchemaNode({
    namespaces: {
      ...rewritten.namespaces,
      [from]: new PostgresNamespaceSchemaNode({
        schemaName: source.schemaName,
        nativeEnums: source.nativeEnums,
        tables: Object.fromEntries(
          Object.entries(source.tables).filter(([name]) => name !== tableName),
        ),
      }),
      [to]: new PostgresNamespaceSchemaNode({
        schemaName: to,
        nativeEnums: destination?.nativeEnums ?? [],
        tables: { ...destination?.tables, [tableName]: moved },
      }),
    },
    roles: rewritten.roles,
    extensions: rewritten.extensions,
    existingSchemas: rewritten.existingSchemas,
    serverVersionNumber: rewritten.serverVersionNumber,
  });
}

/** A schema renamed: both are DDL schema names. */
export interface SchemaRename {
  readonly from: string;
  readonly to: string;
}

/**
 * The schema with one schema renamed, as `ALTER SCHEMA … RENAME TO` renames it: its tables and
 * their policies keep their place in it, and foreign keys and dependencies that name it follow.
 */
export function renameSchemaInPostgresSchema(
  schema: PostgresDatabaseSchemaNode,
  rename: SchemaRename,
): PostgresDatabaseSchemaNode {
  const { from, to } = rename;
  const rewrite: RefRewrite = (ref) =>
    ref[1]?.nodeKind === PostgresSchemaNodeKind.namespace && ref[1].id === from
      ? ref.map((step, index) => (index === 1 ? { nodeKind: step.nodeKind, id: to } : step))
      : ref;
  const rewritten = mapTables(schema, rewrite, (tableSchema, table) => {
    const unchanged = unchangedEdit(table);
    return {
      ...unchanged,
      policy: (policy) =>
        tableSchema === from
          ? { ...unchanged.policy(policy), namespaceId: to }
          : unchanged.policy(policy),
      foreignKey: (fk) =>
        (fk.resolvedReferencedNamespace ?? tableSchema) === from
          ? { ...unchanged.foreignKey(fk), referencedSchema: to }
          : unchanged.foreignKey(fk),
    };
  });
  return new PostgresDatabaseSchemaNode({
    namespaces: Object.fromEntries(
      Object.entries(rewritten.namespaces)
        .filter(([key]) => key !== to)
        .map(([key, namespace]) =>
          key === from
            ? [
                to,
                new PostgresNamespaceSchemaNode({
                  schemaName: to,
                  nativeEnums: namespace.nativeEnums,
                  tables: namespace.tables,
                }),
              ]
            : [key, namespace],
        ),
    ),
    roles: rewritten.roles,
    extensions: rewritten.extensions,
    existingSchemas: rewritten.existingSchemas.map((name) => (name === from ? to : name)),
    serverVersionNumber: rewritten.serverVersionNumber,
  });
}

function withSchema(
  schema: PostgresDatabaseSchemaNode,
  schemaName: string,
): PostgresDatabaseSchemaNode {
  if (schema.existingSchemas.includes(schemaName)) return schema;
  return new PostgresDatabaseSchemaNode({
    namespaces: schema.namespaces,
    roles: schema.roles,
    extensions: schema.extensions,
    existingSchemas: [...schema.existingSchemas, schemaName],
    serverVersionNumber: schema.serverVersionNumber,
  });
}

/** A column rename inside one live schema: `schemaName` is the DDL schema name. */
export interface SchemaColumnRename {
  readonly schemaName: string;
  readonly table: string;
  readonly from: string;
  readonly to: string;
}

/**
 * The schema with one column under its new name. The table's primary key, unique constraints,
 * foreign keys and plain column indexes name it under the new name, foreign keys anywhere that
 * reference it follow it, and every dependency that names it moves with it. An index with an
 * expression or a predicate, and a check, keep their SQL text. Constraint and index names do not
 * change: a unique constraint or foreign key on the column whose name was derived from the old
 * column name gets that name spelled out.
 */
export function renameColumnInPostgresSchema(
  schema: PostgresDatabaseSchemaNode,
  rename: SchemaColumnRename,
): PostgresDatabaseSchemaNode {
  const { schemaName, table: tableName, from, to } = rename;
  const rewrite = stepRewrite(
    schemaName,
    tableName,
    RelationalSchemaNodeKind.column,
    `column:${from}`,
    `column:${to}`,
  );
  const renamed = (column: string) => (column === from ? to : column);
  const referencesTable = (ownSchema: string, fk: SqlForeignKeyIR): boolean =>
    (fk.resolvedReferencedNamespace ?? ownSchema) === schemaName &&
    fk.referencedTable === tableName;
  return mapTables(schema, rewrite, (tableSchema, table) => {
    const unchanged = unchangedEdit(table);
    const followReference = (fk: SqlForeignKeyIR) => ({
      name: fk.name,
      referencedTable: fk.referencedTable,
      referencedColumns: referencesTable(tableSchema, fk)
        ? fk.referencedColumns.map(renamed)
        : fk.referencedColumns,
    });
    if (tableSchema !== schemaName || table.name !== tableName) {
      return { ...unchanged, foreignKey: followReference };
    }
    return {
      ...unchanged,
      columnName: renamed,
      uniqueName: (unique) =>
        unique.name ??
        (unique.columns.includes(from) ? defaultUniqueName(tableName, unique.columns) : undefined),
      foreignKey: (fk) => ({
        ...followReference(fk),
        name:
          fk.name ??
          (fk.columns.includes(from) ? defaultForeignKeyName(tableName, fk.columns) : undefined),
      }),
    };
  });
}

/** A column of one live schema's table: `schemaName` is the DDL schema name. */
export interface SchemaColumnDrop {
  readonly schemaName: string;
  readonly table: string;
  readonly column: string;
}

/**
 * How a column's drop reaches the objects of its table, read the same way whether the schema was
 * built from a contract or introspected, so `migration plan` and `db update` drop the same objects.
 * An object that lists its columns goes with the column when it lists it. A check goes with it when
 * its SQL names the column or its recorded columns include it: introspection records `conkey`, and
 * a contract, which keeps only the predicate, records the columns its SQL names. An index with an
 * expression or a predicate goes with it when its SQL names it, since both sides record such an
 * index as depending on every column of its table. The column drop drops these opaque objects
 * explicitly first, since Postgres keeps one when the name in its text is not a use of the column.
 */
function columnDropReach(dropped: SchemaColumnDrop) {
  const { schemaName, table: tableName, column } = dropped;
  const columnId = `column:${column}`;
  const dependsOnColumn = (refs: readonly SchemaNodeRef[] | undefined) =>
    (refs ?? []).some(
      (ref) =>
        ref[1]?.id === schemaName &&
        ref[2]?.id === tableName &&
        ref.some(
          (step) => step.nodeKind === RelationalSchemaNodeKind.column && step.id === columnId,
        ),
    );
  const mentions = (sql: string | undefined) => sql !== undefined && sqlMentionsColumn(sql, column);
  return {
    listsColumn: (node: {
      readonly columns?: readonly string[] | undefined;
      readonly dependsOn?: readonly SchemaNodeRef[] | undefined;
    }) => (node.columns ?? []).includes(column) || dependsOnColumn(node.dependsOn),
    opaqueIndex: (index: SqlIndexIR) => mentions(index.expression) || mentions(index.where),
    check: (check: SqlCheckConstraintIR) =>
      mentions(check.expression) || dependsOnColumn(check.dependsOn),
  };
}

/** A row-level security policy, by its table's DDL schema, its table and its name. */
export interface PolicyLocation {
  readonly schemaName: string;
  readonly table: string;
  readonly name: string;
}

/**
 * The checks and the indexes with an expression or a predicate that a column's drop drops first,
 * by name: see {@link columnDropReach}. Also the row-level security policies Postgres records as
 * using the column, which it will not drop with it: a policy of the column's table whose SQL names
 * the column, and a policy of another table whose SQL names the column's table and the column. The
 * diff creates again the ones the destination keeps.
 */
export function droppedBeforeColumn(
  schema: PostgresDatabaseSchemaNode,
  dropped: SchemaColumnDrop,
): {
  readonly checks: readonly string[];
  readonly indexes: readonly string[];
  readonly policies: readonly PolicyLocation[];
  /** The objects that use the column which the schema does not show, as the database recorded them. */
  readonly unshown: readonly PostgresColumnDependent[];
} {
  const reach = columnDropReach(dropped);
  const table = Object.values(schema.namespaces).find(
    (namespace) => namespace.schemaName === dropped.schemaName,
  )?.tables[dropped.table];
  const names = (sql: string | undefined, name: string) =>
    sql !== undefined && sqlMentionsColumn(sql, name);
  const usesColumn = (policy: PostgresPolicySchemaNode, ownTable: boolean) =>
    [policy.using, policy.withCheck].some(
      (sql) => names(sql, dropped.column) && (ownTable || names(sql, dropped.table)),
    );
  return {
    checks: (table?.checks ?? []).filter(reach.check).map(({ name }) => name),
    indexes: (table?.indexes ?? []).filter(reach.opaqueIndex).map(({ name }) => name),
    policies: Object.values(schema.namespaces).flatMap((namespace) =>
      Object.values(namespace.tables).flatMap((other) => {
        const ownTable =
          namespace.schemaName === dropped.schemaName && other.name === dropped.table;
        return other.policies
          .filter((policy) => usesColumn(policy, ownTable))
          .map(({ name }) => ({ schemaName: namespace.schemaName, table: other.name, name }));
      }),
    ),
    unshown: (table?.columnDependents ?? []).filter(
      (dependent) => dependent.column === dropped.column,
    ),
  };
}

/**
 * The schema without one column, and without what Postgres drops with it: every index, primary
 * key, unique constraint, foreign key and check of its table that depends on the column, as
 * {@link columnDropReach} reads it.
 */
export function dropColumnInPostgresSchema(
  schema: PostgresDatabaseSchemaNode,
  dropped: SchemaColumnDrop,
): PostgresDatabaseSchemaNode {
  const { schemaName, table: tableName, column } = dropped;
  const reach = columnDropReach(dropped);
  const involves = reach.listsColumn;
  const indexInvolves = (index: SqlIndexIR) =>
    (index.columns ?? []).includes(column) || reach.opaqueIndex(index);
  return withTableEdited(schema, schemaName, tableName, (table) => ({
    columns: Object.fromEntries(Object.entries(table.columns).filter(([name]) => name !== column)),
    primaryKey:
      table.primaryKey === undefined || involves(table.primaryKey) ? undefined : table.primaryKey,
    uniques: table.uniques.filter((unique) => !involves(unique)),
    foreignKeys: table.foreignKeys.filter((fk) => !involves(fk)),
    indexes: table.indexes.filter((index) => !indexInvolves(index)),
    checks: table.checks?.filter((check) => !reach.check(check)),
    columnDependents: table.columnDependents.filter((dependent) => dependent.column !== column),
  }));
}

/** The schema without the check, index or policy the call drops. */
function withoutTableObject(
  schema: PostgresDatabaseSchemaNode,
  call: DropCheckConstraintCall | DropIndexCall | DropPostgresRlsPolicyCall,
): PostgresDatabaseSchemaNode {
  return withTableEdited(
    schema,
    ddlSchemaOfCallSchema(call.schemaName),
    call.tableName,
    (table) => {
      if (call instanceof DropIndexCall) {
        return { indexes: table.indexes.filter(({ name }) => name !== call.indexName) };
      }
      if (call instanceof DropPostgresRlsPolicyCall) {
        return { policies: table.policies.filter(({ name }) => name !== call.policyName) };
      }
      return { checks: table.checks?.filter(({ name }) => name !== call.constraintName) };
    },
  );
}

interface TableParts {
  readonly columns: PostgresTableSchemaNode['columns'];
  readonly primaryKey: PrimaryKey | undefined;
  readonly uniques: PostgresTableSchemaNode['uniques'];
  readonly foreignKeys: PostgresTableSchemaNode['foreignKeys'];
  readonly indexes: PostgresTableSchemaNode['indexes'];
  readonly checks: PostgresTableSchemaNode['checks'] | undefined;
  readonly policies: PostgresTableSchemaNode['policies'];
  readonly columnDependents: PostgresTableSchemaNode['columnDependents'];
}

/** The schema with one table rebuilt from its parts, the parts `edit` returns replaced. */
function withTableEdited(
  schema: PostgresDatabaseSchemaNode,
  schemaName: string,
  tableName: string,
  edit: (table: PostgresTableSchemaNode) => Partial<TableParts>,
): PostgresDatabaseSchemaNode {
  const edited = (table: PostgresTableSchemaNode) => {
    const parts: TableParts = { ...partsOf(table), ...edit(table) };
    return new PostgresTableSchemaNode({
      name: table.name,
      columns: parts.columns,
      ...ifDefined('primaryKey', parts.primaryKey),
      uniques: parts.uniques,
      foreignKeys: parts.foreignKeys,
      indexes: parts.indexes,
      ...ifDefined('checks', parts.checks),
      ...ifDefined('annotations', table.annotations),
      policies: parts.policies,
      columnDependents: parts.columnDependents,
      rlsEnabled: table.rlsEnabled,
    });
  };
  return new PostgresDatabaseSchemaNode({
    namespaces: Object.fromEntries(
      Object.entries(schema.namespaces).map(([key, namespace]) => [
        key,
        namespace.schemaName !== schemaName
          ? namespace
          : new PostgresNamespaceSchemaNode({
              schemaName: namespace.schemaName,
              nativeEnums: namespace.nativeEnums,
              tables: Object.fromEntries(
                Object.entries(namespace.tables).map(([name, table]) => [
                  name,
                  table.name === tableName ? edited(table) : table,
                ]),
              ),
            }),
      ]),
    ),
    roles: schema.roles,
    extensions: schema.extensions,
    existingSchemas: schema.existingSchemas,
    serverVersionNumber: schema.serverVersionNumber,
  });
}

function partsOf(table: PostgresTableSchemaNode): TableParts {
  return {
    columns: table.columns,
    primaryKey: table.primaryKey,
    uniques: table.uniques,
    foreignKeys: table.foreignKeys,
    indexes: table.indexes,
    checks: table.checks,
    policies: table.policies,
    columnDependents: table.columnDependents,
  };
}

function renamedNaming(previous: { readonly prefix?: string | undefined }, name: string) {
  return previous.prefix === undefined ? namingOf(name, undefined) : namingOfLiveName(name);
}

function renameConstraint(
  schema: PostgresDatabaseSchemaNode,
  call: RenameConstraintCall,
): PostgresDatabaseSchemaNode {
  const schemaName = ddlSchemaOfCallSchema(call.schemaName);
  const { tableName, oldConstraintName, newConstraintName } = call;
  const renamed = (name: string | undefined, derived: string) =>
    (name ?? derived) === oldConstraintName ? newConstraintName : name;
  const rewrite = stepRewrite(
    schemaName,
    tableName,
    RelationalSchemaNodeKind.check,
    `check:${oldConstraintName}`,
    `check:${newConstraintName}`,
  );
  return mapTables(schema, rewrite, (tableSchema, table) => {
    if (tableSchema !== schemaName || table.name !== tableName) return undefined;
    const unchanged = unchangedEdit(table);
    switch (call.kind) {
      case 'primaryKey':
        return {
          ...unchanged,
          primaryKeyName: (primaryKey) =>
            renamed(primaryKey.name, defaultPrimaryKeyName(tableName)),
        };
      case 'unique':
        return {
          ...unchanged,
          uniqueName: (unique) =>
            renamed(unique.name, defaultUniqueName(tableName, unique.columns)),
        };
      case 'foreignKey':
        return {
          ...unchanged,
          foreignKey: (fk) => ({
            referencedTable: fk.referencedTable,
            name: renamed(fk.name, defaultForeignKeyName(tableName, fk.columns)),
          }),
        };
      case 'checkConstraint':
        return {
          ...unchanged,
          checkNaming: (check) =>
            check.name === oldConstraintName
              ? renamedNaming(check, newConstraintName)
              : unchanged.checkNaming(check),
        };
    }
  });
}

function renameIndex(
  schema: PostgresDatabaseSchemaNode,
  call: RenameIndexCall,
): PostgresDatabaseSchemaNode {
  const schemaName = ddlSchemaOfCallSchema(call.schemaName);
  const { tableName, oldIndexName, newIndexName } = call;
  const rewrite = stepRewrite(
    schemaName,
    tableName,
    RelationalSchemaNodeKind.index,
    `index:${oldIndexName}`,
    `index:${newIndexName}`,
  );
  return mapTables(schema, rewrite, (tableSchema, table) => {
    if (tableSchema !== schemaName || table.name !== tableName) return undefined;
    const unchanged = unchangedEdit(table);
    return {
      ...unchanged,
      indexNaming: (index) =>
        index.name === oldIndexName
          ? renamedNaming(index, newIndexName)
          : unchanged.indexNaming(index),
    };
  });
}

function renamePolicy(
  schema: PostgresDatabaseSchemaNode,
  call: RenamePostgresRlsPolicyCall,
): PostgresDatabaseSchemaNode {
  const schemaName = ddlSchemaOfCallSchema(call.schemaName);
  const { tableName, oldPolicyName, newPolicyName } = call;
  const rewrite = stepRewrite(
    schemaName,
    tableName,
    PostgresSchemaNodeKind.policy,
    oldPolicyName,
    newPolicyName,
  );
  return mapTables(schema, rewrite, (tableSchema, table) => {
    if (tableSchema !== schemaName || table.name !== tableName) return undefined;
    const unchanged = unchangedEdit(table);
    return {
      ...unchanged,
      policy: (policy) =>
        policy.name === oldPolicyName
          ? { naming: renamedNaming(policy, newPolicyName), tableName: policy.tableName }
          : unchanged.policy(policy),
    };
  });
}

function applied(
  schema: PostgresDatabaseSchemaNode,
  call: WorkingSchemaCall,
): PostgresDatabaseSchemaNode {
  if (call instanceof CreateSchemaCall) return withSchema(schema, call.schemaName);
  if (call instanceof RenameSchemaCall) {
    return renameSchemaInPostgresSchema(schema, { from: call.schemaName, to: call.toSchemaName });
  }
  if (call instanceof SetTableSchemaCall) {
    return moveTableInPostgresSchema(schema, {
      table: call.tableName,
      from: ddlSchemaOfCallSchema(call.schemaName),
      to: call.toSchemaName,
    });
  }
  if (call instanceof RenameTableCall) {
    const renamed = renameTableInPostgresSchema(schema, {
      schemaName: ddlSchemaOfCallSchema(call.schemaName),
      from: call.oldTableName,
      to: call.tableName,
    });
    return call.companions.reduce<PostgresDatabaseSchemaNode>(applied, renamed);
  }
  if (call instanceof RenameColumnCall) {
    const renamed = renameColumnInPostgresSchema(schema, {
      schemaName: ddlSchemaOfCallSchema(call.schemaName),
      table: call.tableName,
      from: call.oldColumnName,
      to: call.columnName,
    });
    return call.companions.reduce<PostgresDatabaseSchemaNode>(applied, renamed);
  }
  if (call instanceof DropColumnCall) {
    return dropColumnInPostgresSchema(schema, {
      schemaName: ddlSchemaOfCallSchema(call.schemaName),
      table: call.tableName,
      column: call.columnName,
    });
  }
  if (
    call instanceof DropCheckConstraintCall ||
    call instanceof DropIndexCall ||
    call instanceof DropPostgresRlsPolicyCall
  ) {
    return withoutTableObject(schema, call);
  }
  if (call instanceof RenameConstraintCall) return renameConstraint(schema, call);
  if (call instanceof RenameIndexCall) return renameIndex(schema, call);
  return renamePolicy(schema, call);
}

/**
 * The schema a migration's renames have produced so far. The planner starts it from the schema it
 * plans from, a hand-written migration from its start contract; each rename call is computed
 * against `current` and then applied, so a later call sees the effect of an earlier one.
 */
export interface WorkingSchema {
  readonly current: PostgresDatabaseSchemaNode;
  apply(call: WorkingSchemaCall): void;
}

/** The working schema of a plan or a migration, starting from `initial`. */
export function createWorkingSchema(initial: PostgresDatabaseSchemaNode): WorkingSchema {
  return new WorkingSchemaImpl(initial);
}

class WorkingSchemaImpl implements WorkingSchema {
  #current: PostgresDatabaseSchemaNode;

  constructor(initial: PostgresDatabaseSchemaNode) {
    this.#current = initial;
  }

  get current(): PostgresDatabaseSchemaNode {
    return this.#current;
  }

  apply(call: WorkingSchemaCall): void {
    this.#current = applied(this.#current, call);
  }
}
