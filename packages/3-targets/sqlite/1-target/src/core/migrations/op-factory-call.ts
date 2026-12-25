/**
 * SQLite migration IR: one concrete `*Call` class per pure factory under
 * `operations/`, plus a shared `SqliteOpFactoryCallNode` abstract base.
 *
 * Each call class carries fully-resolved literal arguments. `CreateTableCall`
 * holds structured `DdlColumn[]` + `DdlTableConstraint[]` and lowers via the
 * adapter's DDL path; other call classes carry flat SQL fragments. Codec /
 * default expansion happens upstream in the issue-planner /
 * strategies, mirroring the Postgres `ColumnSpec` pattern.
 */

import type { ColumnDefault, JsonValue } from '@internal/contract/types';
import { CliStructuredError } from '@internal/errors/control';
import { errorUnfilledPlaceholder, unfilledPlaceholderOperation } from '@internal/errors/migration';
import {
  checkSqlExpressionText,
  createSqlTextSources,
  encodeStoredValue,
  fillKeyProblem,
  fillValueProblem,
  isUnfilledSlot,
  type JsonKeyPath,
  type JsonPath,
  keyPathOf,
  parseJsonPath,
  type SqlMigrationPlanOperation,
  type SqlSlot,
  type SqlTextSources,
  type StoredKeyFillField,
  type StoredValueCodec,
  slotSource,
  sqlOfSlot,
  UnfilledValue,
} from '@internal/family-sql/control';
import type { ExecuteRequestLowerer, Lowerer } from '@internal/family-sql/control-adapter';
import type {
  EnumValueCoordinateJson,
  OpFactoryCall as FrameworkOpFactoryCall,
} from '@internal/framework-components/control';
import {
  expectAbsent,
  expectPresent,
  type MigrationOperationClass,
} from '@internal/framework-components/control';
import type {
  AnyDdlColumnDefault,
  DdlColumn,
  DdlTableConstraint,
} from '@internal/sql-relational-core/ast';
import type { IndexColumn } from '@internal/sql-schema-ir/naming';
import {
  type ImportRequirement,
  jsonToTsSource,
  TsExpression,
  tsArraySource,
  tsObjectSource,
  tsQuotedTextSource,
} from '@internal/ts-render';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase } from '@internal/utils/types';
import {
  columnExistsAst,
  indexExistsAst,
  tableExistsAst,
  tableNameTakenAst,
} from '../../contract-free/checks';
import * as contractFreeDdl from '../../contract-free/ddl';
import { sqliteError } from '../errors';
import { quoteIdentifier, SQLITE_QUOTING } from '../sql-utils';
import { refuseIndexNulls, writtenIndexColumn } from './index-column-ordering';
import { addColumn, dropColumnExecuteSql, renameColumn } from './operations/columns';
import type { SqliteColumnSpec, SqliteIndexSpec, SqliteTableSpec } from './operations/shared';
import { INLINE_AUTOINCREMENT_PRIMARY_KEY, step } from './operations/shared';
import {
  fillStoredKey,
  keyPlace,
  removeStoredKey,
  renameStoredKey,
} from './operations/stored-keys';
import {
  type CascadingForeignKey,
  deleteRows,
  deleteRowsLabel,
  removeStoredValue,
  removeStoredValueAtPath,
  replaceStoredValue,
  replaceStoredValueAtPath,
  storedValueText,
} from './operations/stored-values';
import {
  type ColumnShape,
  indexDefinitionCheck,
  tableColumnsCheck,
} from './operations/structure-checks';
import {
  type RecreatePostcheck,
  recreateTable,
  renameChangesOnlyCase,
  renameTableSteps,
  renameTableViaName,
} from './operations/tables';
import { buildCreateIndexSql, buildDropIndexSql } from './planner-ddl-builders';
import type { SqlitePlanTargetDetails } from './planner-target-details';
import { buildTargetDetails } from './planner-target-details';

type Op = SqlMigrationPlanOperation<SqlitePlanTargetDetails>;

export const MIGRATION_MODULE = '<migrations.module>';

abstract class SqliteOpFactoryCallNode extends TsExpression implements FrameworkOpFactoryCall {
  abstract readonly factoryName: string;
  abstract readonly operationClass: MigrationOperationClass;
  abstract readonly label: string;
  abstract toOp(lowerer?: Lowerer): Op | Promise<Op>;

  /** The operations this call lowers to, in order: one, unless the call carries companions. */
  toOps(lowerer?: ExecuteRequestLowerer): readonly (Op | Promise<Op>)[] {
    return [this.toOp(lowerer)];
  }

  importRequirements(): readonly ImportRequirement[] {
    return [{ moduleSpecifier: MIGRATION_MODULE, symbol: this.factoryName }];
  }

  protected freeze(): void {
    Object.freeze(this);
  }
}

export type { SqliteOpFactoryCallNode };

/** Whether `call` is one of this target's calls, which lower through {@link SqliteOpFactoryCallNode.toOps}. */
export function isSqliteOpFactoryCall(
  call: FrameworkOpFactoryCall,
): call is SqliteOpFactoryCallNode {
  return call instanceof SqliteOpFactoryCallNode;
}

// ============================================================================
// Table
// ============================================================================

// ---------------------------------------------------------------------------
// TypeScript rendering helpers for DdlColumn / DdlTableConstraint
// ---------------------------------------------------------------------------

interface WrittenCall {
  readonly source: string;
  readonly imports: readonly ImportRequirement[];
}

function renderDdlColumnDefault(def: AnyDdlColumnDefault | undefined, sql: SqlTextSources): string {
  if (!def) return '';
  if (def.kind === 'literal') {
    return `lit(${jsonToTsSource(def.value)})`;
  }
  return `fn(${sql.source(def.expression.text)})`;
}

function renderDdlColumnAsTsCall(column: DdlColumn, sql: SqlTextSources): string {
  const opts: string[] = [];
  if (column.notNull) opts.push('notNull: true');
  if (column.primaryKey) opts.push('primaryKey: true');
  if (column.default) opts.push(`default: ${renderDdlColumnDefault(column.default, sql)}`);
  if (column.codecRef) opts.push(`codecRef: ${jsonToTsSource(column.codecRef)}`);
  const optsStr = opts.length > 0 ? `, { ${opts.join(', ')} }` : '';
  return `col(${jsonToTsSource(column.name)}, ${jsonToTsSource(column.type)}${optsStr})`;
}

function renderDdlConstraintAsTsCall(constraint: DdlTableConstraint): string {
  switch (constraint.kind) {
    case 'primary-key': {
      const nameOpt = constraint.name ? `, { name: ${jsonToTsSource(constraint.name)} }` : '';
      return `primaryKey(${jsonToTsSource(constraint.columns)}${nameOpt})`;
    }
    case 'foreign-key': {
      const opts: string[] = [];
      if (constraint.name) opts.push(`name: ${jsonToTsSource(constraint.name)}`);
      if (constraint.onDelete) opts.push(`onDelete: ${jsonToTsSource(constraint.onDelete)}`);
      if (constraint.onUpdate) opts.push(`onUpdate: ${jsonToTsSource(constraint.onUpdate)}`);
      const optsStr = opts.length > 0 ? `, { ${opts.join(', ')} }` : '';
      return `foreignKey(${jsonToTsSource(constraint.columns)}, ${jsonToTsSource(constraint.refTable)}, ${jsonToTsSource(constraint.refColumns)}${optsStr})`;
    }
    case 'unique': {
      const nameOpt = constraint.name ? `, { name: ${jsonToTsSource(constraint.name)} }` : '';
      return `unique(${jsonToTsSource(constraint.columns)}${nameOpt})`;
    }
    case 'check-expression':
      throw sqliteError(
        'CONTRACT.CONSTRAINT_INVALID',
        `The SQLite target does not support CHECK constraints (constraint "${constraint.name}"). The "checkConstraint" capability is Postgres-only — remove the "@@check" / "check()" declaration, or target Postgres.`,
        { meta: { constraintName: constraint.name } },
      );
  }
}

function constraintImportSymbols(constraints: readonly DdlTableConstraint[] | undefined): string[] {
  if (!constraints || constraints.length === 0) return [];
  const symbols = new Set<string>();
  for (const c of constraints) {
    if (c.kind === 'primary-key') symbols.add('primaryKey');
    else if (c.kind === 'foreign-key') symbols.add('foreignKey');
    else if (c.kind === 'unique') symbols.add('unique');
  }
  return [...symbols];
}

function defaultImportSymbols(columns: readonly DdlColumn[]): string[] {
  const symbols = new Set<string>();
  for (const col of columns) {
    if (col.default?.kind === 'literal') symbols.add('lit');
    else if (col.default?.kind === 'function') symbols.add('fn');
  }
  return [...symbols];
}

function columnShapesOf(
  columns: readonly DdlColumn[],
  constraints: readonly DdlTableConstraint[] | undefined,
): ColumnShape[] {
  const primaryKey = constraints?.find((constraint) => constraint.kind === 'primary-key');
  return columns.map((column) => {
    if (column.type.endsWith(INLINE_AUTOINCREMENT_PRIMARY_KEY)) {
      return {
        name: column.name,
        typeSql: column.type.slice(0, -INLINE_AUTOINCREMENT_PRIMARY_KEY.length),
        notNull: false,
        primaryKeyPosition: 1,
      };
    }
    return {
      name: column.name,
      typeSql: column.type,
      notNull: column.notNull === true,
      primaryKeyPosition: column.primaryKey
        ? 1
        : (primaryKey?.columns.indexOf(column.name) ?? -1) + 1,
    };
  });
}

export class CreateTableCall extends SqliteOpFactoryCallNode {
  readonly factoryName = 'createTable' as const;
  readonly operationClass = 'additive' as const;
  readonly tableName: string;
  readonly columns: readonly DdlColumn[];
  readonly constraints: readonly DdlTableConstraint[] | undefined;
  readonly label: string;

  constructor(
    tableName: string,
    columns: readonly DdlColumn[],
    constraints?: readonly DdlTableConstraint[],
  ) {
    super();
    this.tableName = tableName;
    this.columns = Object.freeze([...columns]);
    this.constraints = constraints ? Object.freeze([...constraints]) : undefined;
    this.label = `Create table ${tableName}`;
    this.freeze();
  }

  async toOp(lowerer?: ExecuteRequestLowerer): Promise<Op> {
    if (lowerer === undefined) {
      throw sqliteError(
        'MIGRATION.SQLITE_CONTROL_STACK_MISSING',
        `CreateTableCall.toOp: a DDL lowerer is required on the SQLite planner path (table "${this.tableName}"). Pass the control adapter to createSqliteMigrationPlanner.`,
        { meta: { factory: this.factoryName, tableName: this.tableName } },
      );
    }
    const ddlNode = contractFreeDdl.createTable({
      table: this.tableName,
      columns: this.columns,
      ...ifDefined('constraints', this.constraints),
    });
    const statement = await lowerer.lowerToExecuteRequest(ddlNode);
    const tableName = this.tableName;
    const tableChecks = tableExistsAst(tableName);
    const absent = await lowerer.lowerToExecuteRequest(tableChecks.tableAbsent());
    const present = await lowerer.lowerToExecuteRequest(tableChecks.tablePresent());
    return {
      id: `table.${tableName}`,
      label: `Create table ${tableName}`,
      summary: `Creates table ${tableName} with required columns`,
      operationClass: 'additive',
      target: { id: 'sqlite', details: buildTargetDetails('table', tableName) },
      precheck: [
        step(
          `ensure table "${tableName}" does not exist`,
          absent.sql,
          absent.params,
          expectAbsent(`table "${tableName}"`),
        ),
      ],
      execute: [
        {
          description: `create table "${tableName}"`,
          sql: statement.sql,
          params: statement.params ?? [],
        },
      ],
      postcheck: [
        step(
          `verify table "${tableName}" exists`,
          present.sql,
          present.params,
          expectPresent(`table "${tableName}"`),
        ),
        tableColumnsCheck(tableName, columnShapesOf(this.columns, this.constraints)),
      ],
    };
  }

  renderTypeScript(): string {
    return this.#written().source;
  }

  #written(): WrittenCall {
    const sql = createSqlTextSources(MIGRATION_MODULE);
    const columnsList = this.columns
      .map((column) => renderDdlColumnAsTsCall(column, sql))
      .join(', ');
    const constraintsList = this.constraints
      ? this.constraints.map(renderDdlConstraintAsTsCall).join(', ')
      : undefined;

    const opts: string[] = [];
    opts.push(`table: ${jsonToTsSource(this.tableName)}`);
    opts.push(`columns: [${columnsList}]`);
    if (constraintsList) opts.push(`constraints: [${constraintsList}]`);

    return { source: `this.createTable({ ${opts.join(', ')} })`, imports: sql.imports() };
  }

  override importRequirements(): readonly ImportRequirement[] {
    const req: ImportRequirement[] = [];
    if (this.columns.length > 0) {
      req.push({ moduleSpecifier: MIGRATION_MODULE, symbol: 'col' });
      for (const sym of defaultImportSymbols(this.columns)) {
        req.push({ moduleSpecifier: MIGRATION_MODULE, symbol: sym });
      }
    }
    for (const sym of constraintImportSymbols(this.constraints)) {
      req.push({ moduleSpecifier: MIGRATION_MODULE, symbol: sym });
    }
    req.push(...this.#written().imports);
    return req;
  }
}

export class DropTableCall extends SqliteOpFactoryCallNode {
  readonly factoryName = 'dropTable' as const;
  readonly operationClass = 'destructive' as const;
  readonly tableName: string;
  readonly label: string;

  constructor(tableName: string) {
    super();
    this.tableName = tableName;
    this.label = `Drop table "${tableName}"`;
    this.freeze();
  }

  async toOp(lowerer?: ExecuteRequestLowerer): Promise<Op> {
    if (lowerer === undefined) {
      throw sqliteError(
        'MIGRATION.SQLITE_CONTROL_STACK_MISSING',
        `DropTableCall.toOp: a lowerer is required on the SQLite planner path (table "${this.tableName}"). Pass the control adapter to createSqliteMigrationPlanner.`,
        { meta: { factory: this.factoryName, tableName: this.tableName } },
      );
    }
    const checks = tableExistsAst(this.tableName);
    const present = await lowerer.lowerToExecuteRequest(checks.tablePresent());
    const absent = await lowerer.lowerToExecuteRequest(checks.tableAbsent());
    return {
      id: `dropTable.${this.tableName}`,
      label: `Drop table "${this.tableName}"`,
      summary: `Drops table ${this.tableName} which is not in the contract`,
      operationClass: 'destructive',
      target: { id: 'sqlite', details: buildTargetDetails('table', this.tableName) },
      precheck: [
        step(
          `ensure table "${this.tableName}" exists`,
          present.sql,
          present.params,
          expectPresent(`table "${this.tableName}"`),
        ),
      ],
      execute: [
        step(`drop table "${this.tableName}"`, `DROP TABLE ${quoteIdentifier(this.tableName)}`),
      ],
      postcheck: [
        step(
          `verify table "${this.tableName}" is gone`,
          absent.sql,
          absent.params,
          expectAbsent(`table "${this.tableName}"`),
        ),
      ],
    };
  }

  renderTypeScript(): string {
    return `this.dropTable({ table: ${jsonToTsSource(this.tableName)} })`;
  }

  override importRequirements(): readonly ImportRequirement[] {
    return [];
  }
}

/** An index SQLite cannot rename, dropped and created again under its new name. */
export interface IndexReplacement {
  readonly drop: DropIndexCall;
  readonly create: CreateIndexCall;
}

/** A call a table or column rename carries to replace an index whose name derives from the old name. */
export type RenameCompanionCall = DropIndexCall | CreateIndexCall;

/** The replaced indexes' drops, then their creates, since a create may take a dropped name. */
export function indexReplacementCalls(
  replacements: readonly IndexReplacement[],
): RenameCompanionCall[] {
  return [...replacements.map(({ drop }) => drop), ...replacements.map(({ create }) => create)];
}

export class RenameTableCall extends SqliteOpFactoryCallNode {
  readonly factoryName = 'renameTable' as const;
  readonly operationClass = 'widening' as const;
  readonly oldTableName: string;
  /** The new name: the table's contract-side identity after the rename. */
  readonly tableName: string;
  readonly label: string;
  /** The indexes named after the old table, which SQLite cannot rename, so it replaces them. */
  readonly indexReplacements: readonly IndexReplacement[];
  /**
   * The replacements' drops, then their creates. They run after the table rename and are never
   * rendered on their own.
   */
  readonly companions: readonly FrameworkOpFactoryCall[];

  constructor(
    oldTableName: string,
    tableName: string,
    indexReplacements: readonly IndexReplacement[],
  ) {
    super();
    this.oldTableName = oldTableName;
    this.tableName = tableName;
    this.label = `Rename table ${oldTableName} to ${tableName}`;
    this.indexReplacements = Object.freeze([...indexReplacements]);
    this.companions = Object.freeze(indexReplacementCalls(indexReplacements));
    this.freeze();
  }

  /** The id of the operation this call lowers to. */
  get operationId(): string {
    return `renameTable.${this.oldTableName}`;
  }

  override toOps(lowerer?: ExecuteRequestLowerer): readonly Promise<Op>[] {
    return [
      this.toOp(lowerer),
      ...indexReplacementCalls(this.indexReplacements).map((companion) => companion.toOp(lowerer)),
    ];
  }

  async toOp(lowerer?: ExecuteRequestLowerer): Promise<Op> {
    if (lowerer === undefined) {
      throw sqliteError(
        'MIGRATION.SQLITE_CONTROL_STACK_MISSING',
        `RenameTableCall.toOp: a lowerer is required on the SQLite planner path (table "${this.oldTableName}"). Pass the control adapter to createSqliteMigrationPlanner.`,
        { meta: { factory: this.factoryName, tableName: this.oldTableName } },
      );
    }
    const fromChecks = tableExistsAst(this.oldTableName);
    const toChecks = tableExistsAst(this.tableName);
    const fromPresent = await lowerer.lowerToExecuteRequest(fromChecks.tablePresent());
    const onlyCase = renameChangesOnlyCase(this.oldTableName, this.tableName);
    const toAbsent = await lowerer.lowerToExecuteRequest(
      onlyCase ? toChecks.tableAbsent() : tableNameTakenAst(this.tableName).nameFree(),
    );
    const viaName = renameTableViaName(this.tableName);
    const viaAbsent = onlyCase
      ? await lowerer.lowerToExecuteRequest(tableExistsAst(viaName).tableAbsent())
      : undefined;
    const toPresent = await lowerer.lowerToExecuteRequest(toChecks.tablePresent());
    const fromAbsent = await lowerer.lowerToExecuteRequest(fromChecks.tableAbsent());
    return {
      id: this.operationId,
      label: this.label,
      summary: `Renames table ${this.oldTableName} to ${this.tableName}, keeping its rows`,
      operationClass: 'widening',
      target: { id: 'sqlite', details: buildTargetDetails('table', this.tableName) },
      precheck: [
        step(
          `ensure table "${this.oldTableName}" exists`,
          fromPresent.sql,
          fromPresent.params,
          expectPresent(`table "${this.oldTableName}"`),
        ),
        step(
          onlyCase
            ? `ensure table "${this.tableName}" does not exist`
            : `ensure no table or index is named "${this.tableName}" in any case`,
          toAbsent.sql,
          toAbsent.params,
          expectAbsent(
            onlyCase
              ? `table "${this.tableName}"`
              : `a table or index named "${this.tableName}" in any case`,
          ),
        ),
        ...(viaAbsent === undefined
          ? []
          : [
              step(
                `ensure table "${viaName}" does not exist (a rename that only changes case passes through this temporary name, because SQLite compares table names without case)`,
                viaAbsent.sql,
                viaAbsent.params,
                expectAbsent(`table "${viaName}"`),
              ),
            ]),
      ],
      execute: renameTableSteps(this.oldTableName, this.tableName),
      // Both postchecks: the runner skips an operation whose postcheck
      // already holds, and "the new table exists" alone would skip a rename
      // that never happened when both tables exist.
      postcheck: [
        step(
          `verify table "${this.tableName}" exists`,
          toPresent.sql,
          toPresent.params,
          expectPresent(`table "${this.tableName}"`),
        ),
        step(
          `verify table "${this.oldTableName}" no longer exists`,
          fromAbsent.sql,
          fromAbsent.params,
          expectAbsent(`table "${this.oldTableName}"`),
        ),
      ],
    };
  }

  renderTypeScript(): string {
    return `...this.renameTable({ table: ${jsonToTsSource(this.oldTableName)}, to: ${jsonToTsSource(this.tableName)} })`;
  }

  override importRequirements(): readonly ImportRequirement[] {
    return [];
  }
}

export class RenameColumnCall extends SqliteOpFactoryCallNode {
  readonly factoryName = 'renameColumn' as const;
  // `widening` for the same reason as `RenameTableCall`.
  readonly operationClass = 'widening' as const;
  readonly tableName: string;
  readonly oldColumnName: string;
  /** The new name: the column's contract-side identity after the rename. */
  readonly columnName: string;
  readonly label: string;
  /** The indexes on the column whose wire names change, which SQLite cannot rename. */
  readonly indexReplacements: readonly IndexReplacement[];
  /**
   * The replacements' drops, then their creates. They run after the column rename and are never
   * rendered on their own.
   */
  readonly companions: readonly FrameworkOpFactoryCall[];

  constructor(
    tableName: string,
    oldColumnName: string,
    columnName: string,
    indexReplacements: readonly IndexReplacement[],
  ) {
    super();
    this.tableName = tableName;
    this.oldColumnName = oldColumnName;
    this.columnName = columnName;
    this.label = `Rename column ${oldColumnName} on ${tableName} to ${columnName}`;
    this.indexReplacements = Object.freeze([...indexReplacements]);
    this.companions = Object.freeze(indexReplacementCalls(indexReplacements));
    this.freeze();
  }

  override toOps(lowerer?: ExecuteRequestLowerer): readonly Promise<Op>[] {
    return [
      this.toOp(lowerer),
      ...indexReplacementCalls(this.indexReplacements).map((companion) => companion.toOp(lowerer)),
    ];
  }

  async toOp(lowerer?: ExecuteRequestLowerer): Promise<Op> {
    if (lowerer === undefined) {
      throw sqliteError(
        'MIGRATION.SQLITE_CONTROL_STACK_MISSING',
        `RenameColumnCall.toOp: a lowerer is required on the SQLite planner path (column "${this.oldColumnName}" on table "${this.tableName}"). Pass the control adapter to createSqliteMigrationPlanner.`,
        { meta: { factory: this.factoryName, tableName: this.tableName } },
      );
    }
    return renameColumn(this.tableName, this.oldColumnName, this.columnName, lowerer);
  }

  renderTypeScript(): string {
    return `...this.renameColumn({ table: ${jsonToTsSource(this.tableName)}, column: ${jsonToTsSource(this.oldColumnName)}, to: ${jsonToTsSource(this.columnName)} })`;
  }

  override importRequirements(): readonly ImportRequirement[] {
    return [];
  }
}

function refuseUnsafeCopyExpressions(
  tableName: string,
  option: 'copyExpressions' | 'temporaryValues',
  expressions: Readonly<Record<string, SqlSlot>>,
): void {
  for (const [column, expression] of Object.entries(expressions)) {
    if (expression.kind !== 'sql') continue;
    const refused = checkSqlExpressionText(expression.sql, SQLITE_QUOTING);
    if (refused === undefined) continue;
    const call = `recreateTable({ tableName: ${jsonToTsSource(tableName)} })`;
    throw sqliteError(
      'MIGRATION.SQL_EXPRESSION_INVALID',
      `${call}: ${option}.${column} ${JSON.stringify(expression.sql)} holds ${refused}, which could end or extend the INSERT … SELECT statement it is written into`,
      {
        why: 'A copy expression or a temporary value is written into the SELECT that copies the rows into the rebuilt table. The check refuses a semicolon, a SQL comment, dollar quoting, and a comma or a statement keyword outside parentheses, since each could end or extend that statement; it does not check that the text is valid SQL.',
        fix: `Write ${option}.${column} as one SQL expression over the old table's columns, such as CAST("${column}" AS INTEGER). If it holds a comma or a keyword such as FROM outside parentheses, wrap it in parentheses.`,
        meta: { call, field: `${option}.${column}`, expression: expression.sql, refused },
      },
    );
  }
}

function refuseUnknownCopyExpressionColumns(
  tableName: string,
  contractTable: SqliteTableSpec,
  named: {
    readonly copyExpressions: Readonly<Record<string, SqlSlot>>;
    readonly temporaryValues: Readonly<Record<string, SqlSlot>>;
    readonly retypedColumns: readonly string[];
  },
): void {
  const columns = contractTable.columns.map((column) => column.name);
  const unknown = [
    ...Object.keys(named.copyExpressions).map((key) => ({ option: `copyExpressions.${key}`, key })),
    ...Object.keys(named.temporaryValues).map((key) => ({ option: `temporaryValues.${key}`, key })),
    ...named.retypedColumns.map((key) => ({
      option: `retypedColumns entry ${JSON.stringify(key)}`,
      key,
    })),
  ].find(({ key }) => !columns.includes(key));
  if (unknown === undefined) return;
  const call = `recreateTable({ tableName: ${jsonToTsSource(tableName)} })`;
  throw sqliteError(
    'MIGRATION.COPY_EXPRESSION_COLUMN_UNKNOWN',
    `${call}: ${unknown.option} names no column of the new table. Its columns are ${columns.map((column) => JSON.stringify(column)).join(', ')}.`,
    {
      why: 'Each key of copyExpressions and temporaryValues, and each entry of retypedColumns, names a column of the new table. One that names no column applies to nothing, so the column meant would be copied unchanged or left without a value, or its values would go unchecked.',
      fix: 'Name a column in contractTable.columns, with the same letters and case.',
      meta: { call, key: unknown.key, columns },
    },
  );
}

/**
 * A temporary value fills a column the old table does not have, and only that: for a column the
 * old table has it would replace every existing value, and a column with a copy expression is
 * already filled by its conversion.
 */
function refuseMisplacedTemporaryValues(
  tableName: string,
  schemaColumnNames: readonly string[],
  copyExpressions: Readonly<Record<string, SqlSlot>>,
  temporaryValues: Readonly<Record<string, SqlSlot>>,
): void {
  const call = `recreateTable({ tableName: ${jsonToTsSource(tableName)} })`;
  for (const column of Object.keys(temporaryValues)) {
    if (schemaColumnNames.includes(column)) {
      throw sqliteError(
        'MIGRATION.TEMPORARY_VALUE_INVALID',
        `${call}: temporaryValues.${column} names a column the old table already has, so the copy would replace every value of it.`,
        {
          why: 'A temporary value fills a new column in the existing rows. A column the old table has keeps its values through the copy, or is converted by a copy expression.',
          fix: `Remove temporaryValues.${column}. To change the values of "${column}", write a conversion in copyExpressions.${column} instead.`,
          meta: { call, column, reason: 'existingColumn' },
        },
      );
    }
    if (Object.hasOwn(copyExpressions, column)) {
      throw sqliteError(
        'MIGRATION.TEMPORARY_VALUE_INVALID',
        `${call}: "${column}" is named in both copyExpressions and temporaryValues, so it would be filled twice.`,
        {
          why: 'A column is filled either by the conversion in copyExpressions or by a temporary value, not both.',
          fix: `Keep one of copyExpressions.${column} and temporaryValues.${column}.`,
          meta: { call, column, reason: 'alsoConverted' },
        },
      );
    }
  }
}

function sqlOfSlots(slots: Readonly<Record<string, SqlSlot>>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(slots).flatMap(([column, slot]) => {
      const sql = sqlOfSlot(slot);
      return sql === undefined ? [] : [[column, sql]];
    }),
  );
}

export class RecreateTableCall extends SqliteOpFactoryCallNode {
  readonly factoryName = 'recreateTable' as const;
  readonly operationClass: MigrationOperationClass;
  readonly tableName: string;
  readonly contractTable: SqliteTableSpec;
  readonly schemaColumnNames: readonly string[];
  readonly indexes: readonly SqliteIndexSpec[];
  readonly summary: string;
  readonly postchecks: readonly RecreatePostcheck[];
  readonly label: string;
  /** The conversion each named column of the new table is copied through, in place of the live column. */
  readonly copyExpressions: Readonly<Record<string, SqlSlot>>;
  /** The value each named new column takes in the existing rows. */
  readonly temporaryValues: Readonly<Record<string, SqlSlot>>;
  /** The columns whose type changes; the rebuild checks each after its copy, as a conversion when it has a copy expression and as SQLite's cast otherwise. */
  readonly retypedColumns: readonly string[];

  constructor(args: {
    tableName: string;
    contractTable: SqliteTableSpec;
    schemaColumnNames: readonly string[];
    indexes: readonly SqliteIndexSpec[];
    summary: string;
    postchecks: readonly RecreatePostcheck[];
    operationClass: MigrationOperationClass;
    copyExpressions?: Readonly<Record<string, SqlSlot>>;
    temporaryValues?: Readonly<Record<string, SqlSlot>>;
    retypedColumns?: readonly string[];
  }) {
    super();
    refuseUnsafeCopyExpressions(args.tableName, 'copyExpressions', args.copyExpressions ?? {});
    refuseUnsafeCopyExpressions(args.tableName, 'temporaryValues', args.temporaryValues ?? {});
    refuseUnknownCopyExpressionColumns(args.tableName, args.contractTable, {
      copyExpressions: args.copyExpressions ?? {},
      temporaryValues: args.temporaryValues ?? {},
      retypedColumns: args.retypedColumns ?? [],
    });
    refuseMisplacedTemporaryValues(
      args.tableName,
      args.schemaColumnNames,
      args.copyExpressions ?? {},
      args.temporaryValues ?? {},
    );
    for (const index of args.indexes) refuseIndexNulls(index.name, index.columns);
    this.copyExpressions = Object.freeze({ ...args.copyExpressions });
    this.temporaryValues = Object.freeze({ ...args.temporaryValues });
    this.retypedColumns = Object.freeze([...(args.retypedColumns ?? [])]);
    this.tableName = args.tableName;
    this.contractTable = args.contractTable;
    this.schemaColumnNames = args.schemaColumnNames;
    this.indexes = args.indexes;
    this.summary = args.summary;
    this.postchecks = args.postchecks;
    this.operationClass = args.operationClass;
    this.label = `Recreate table ${args.tableName}`;
    this.freeze();
  }

  async toOp(lowerer?: ExecuteRequestLowerer): Promise<Op> {
    if (lowerer === undefined) {
      throw sqliteError(
        'MIGRATION.SQLITE_CONTROL_STACK_MISSING',
        `RecreateTableCall.toOp: a lowerer is required on the SQLite planner path (table "${this.tableName}"). Pass the control adapter to createSqliteMigrationPlanner.`,
        { meta: { factory: this.factoryName, tableName: this.tableName } },
      );
    }
    const copies = Object.entries(this.copyExpressions);
    if (copies.some(([, expression]) => isUnfilledSlot(expression))) {
      return unfilledPlaceholderOperation(this.label);
    }
    return recreateTable(
      {
        tableName: this.tableName,
        contractTable: this.contractTable,
        schemaColumnNames: this.schemaColumnNames,
        indexes: this.indexes,
        summary: this.summary,
        postchecks: this.postchecks,
        operationClass: this.operationClass,
        retypedColumns: this.retypedColumns,
        ...(copies.length === 0 ? {} : { copyExpressions: sqlOfSlots(this.copyExpressions) }),
        ...(Object.keys(this.temporaryValues).length === 0
          ? {}
          : { temporaryValues: sqlOfSlots(this.temporaryValues) }),
      },
      lowerer,
    );
  }

  #slotsSource(slots: Readonly<Record<string, SqlSlot>>, sql: SqlTextSources): string {
    const entries = Object.entries(slots).map(
      ([column, expression]) => `${jsonToTsSource(column)}: ${slotSource(expression, sql)}`,
    );
    return `{ ${entries.join(', ')} }`;
  }

  renderTypeScript(): string {
    return this.#written().source;
  }

  override importRequirements(): readonly ImportRequirement[] {
    return [
      ...(Object.values(this.copyExpressions).some(isUnfilledSlot)
        ? [{ moduleSpecifier: MIGRATION_MODULE, symbol: 'placeholder' }]
        : []),
      ...this.#written().imports,
    ];
  }

  #written(): WrittenCall {
    const sql = createSqlTextSources(MIGRATION_MODULE);
    const args = tsObjectSource([
      ['tableName', jsonToTsSource(this.tableName)],
      ['contractTable', renderTableSpec(this.contractTable, sql)],
      ['schemaColumnNames', jsonToTsSource(this.schemaColumnNames)],
      [
        'indexes',
        jsonToTsSource(
          this.indexes.map((index) => ({
            name: index.name,
            columns: index.columns.map(writtenIndexColumn),
            ...(index.unique === true ? { unique: true } : {}),
          })),
        ),
      ],
      ['summary', jsonToTsSource(this.summary)],
      ['postchecks', tsArraySource(this.postchecks.map(renderPostcheck))],
      ['operationClass', jsonToTsSource(this.operationClass)],
      ...(Object.keys(this.copyExpressions).length === 0
        ? []
        : [['copyExpressions', this.#slotsSource(this.copyExpressions, sql)] as const]),
      ...(Object.keys(this.temporaryValues).length === 0
        ? []
        : [['temporaryValues', this.#slotsSource(this.temporaryValues, sql)] as const]),
      ...(this.retypedColumns.length === 0
        ? []
        : [['retypedColumns', jsonToTsSource(this.retypedColumns)] as const]),
    ]);
    return { source: `this.recreateTable(${args})`, imports: sql.imports() };
  }
}

// ============================================================================
// Column
// ============================================================================

export class AddColumnCall extends SqliteOpFactoryCallNode {
  readonly factoryName = 'addColumn' as const;
  readonly operationClass = 'additive' as const;
  readonly tableName: string;
  readonly columnName: string;
  readonly column: SqliteColumnSpec;
  readonly label: string;

  constructor(tableName: string, column: SqliteColumnSpec) {
    super();
    this.tableName = tableName;
    this.columnName = column.name;
    this.column = column;
    this.label = `Add column ${column.name} on ${tableName}`;
    this.freeze();
  }

  async toOp(lowerer?: ExecuteRequestLowerer): Promise<Op> {
    if (lowerer === undefined) {
      throw sqliteError(
        'MIGRATION.SQLITE_CONTROL_STACK_MISSING',
        `AddColumnCall.toOp: a lowerer is required on the SQLite planner path (column "${this.column.name}" on table "${this.tableName}"). Pass the control adapter to createSqliteMigrationPlanner.`,
        {
          meta: {
            factory: this.factoryName,
            tableName: this.tableName,
            columnName: this.column.name,
          },
        },
      );
    }
    return addColumn(this.tableName, this.column, lowerer);
  }

  renderTypeScript(): string {
    return this.#written().source;
  }

  override importRequirements(): readonly ImportRequirement[] {
    return this.#written().imports;
  }

  #written(): WrittenCall {
    const sql = createSqlTextSources(MIGRATION_MODULE);
    const source = `this.addColumn({ table: ${jsonToTsSource(this.tableName)}, column: ${renderColumnSpec(this.column, sql)} })`;
    return { source, imports: sql.imports() };
  }
}

export class DropColumnCall extends SqliteOpFactoryCallNode {
  readonly factoryName = 'dropColumn' as const;
  readonly operationClass = 'destructive' as const;
  readonly tableName: string;
  readonly columnName: string;
  readonly label: string;

  constructor(tableName: string, columnName: string) {
    super();
    this.tableName = tableName;
    this.columnName = columnName;
    this.label = `Drop column "${columnName}" from "${tableName}"`;
    this.freeze();
  }

  async toOp(lowerer?: ExecuteRequestLowerer): Promise<Op> {
    if (lowerer === undefined) {
      throw sqliteError(
        'MIGRATION.SQLITE_CONTROL_STACK_MISSING',
        `DropColumnCall.toOp: a lowerer is required on the SQLite planner path (column "${this.columnName}" on table "${this.tableName}"). Pass the control adapter to createSqliteMigrationPlanner.`,
        {
          meta: {
            factory: this.factoryName,
            tableName: this.tableName,
            columnName: this.columnName,
          },
        },
      );
    }
    const checks = columnExistsAst(this.tableName, this.columnName);
    const present = await lowerer.lowerToExecuteRequest(checks.columnPresent());
    const absent = await lowerer.lowerToExecuteRequest(checks.columnAbsent());
    return {
      id: `dropColumn.${this.tableName}.${this.columnName}`,
      label: `Drop column "${this.columnName}" from "${this.tableName}"`,
      summary: `Drops column ${this.columnName} on ${this.tableName} which is not in the contract`,
      operationClass: 'destructive',
      target: {
        id: 'sqlite',
        details: buildTargetDetails('column', this.columnName, this.tableName),
      },
      precheck: [
        step(
          `ensure column "${this.columnName}" exists on "${this.tableName}"`,
          present.sql,
          present.params,
          expectPresent(`column "${this.columnName}" on "${this.tableName}"`),
        ),
      ],
      execute: [
        step(
          `drop column "${this.columnName}" from "${this.tableName}"`,
          dropColumnExecuteSql(this.tableName, this.columnName),
        ),
      ],
      postcheck: [
        step(
          `verify column "${this.columnName}" is gone from "${this.tableName}"`,
          absent.sql,
          absent.params,
          expectAbsent(`column "${this.columnName}" on "${this.tableName}"`),
        ),
      ],
    };
  }

  renderTypeScript(): string {
    return `this.dropColumn({ table: ${jsonToTsSource(this.tableName)}, column: ${jsonToTsSource(this.columnName)} })`;
  }

  override importRequirements(): readonly ImportRequirement[] {
    return [];
  }
}

// ============================================================================
// Index
// ============================================================================

export class CreateIndexCall extends SqliteOpFactoryCallNode {
  readonly factoryName = 'createIndex' as const;
  readonly operationClass = 'additive' as const;
  readonly tableName: string;
  readonly indexName: string;
  readonly columns: readonly IndexColumn[];
  readonly unique: boolean;
  readonly label: string;

  constructor(
    tableName: string,
    indexName: string,
    columns: readonly IndexColumn[],
    unique = false,
  ) {
    super();
    this.tableName = tableName;
    this.indexName = indexName;
    this.columns = columns;
    this.unique = unique;
    refuseIndexNulls(indexName, columns);
    this.label = `Create ${unique ? 'unique ' : ''}index ${indexName} on ${tableName}`;
    this.freeze();
  }

  /** The id of the operation this call lowers to. */
  get operationId(): string {
    return `index.${this.tableName}.${this.indexName}`;
  }

  async toOp(lowerer?: ExecuteRequestLowerer): Promise<Op> {
    if (lowerer === undefined) {
      throw sqliteError(
        'MIGRATION.SQLITE_CONTROL_STACK_MISSING',
        `CreateIndexCall.toOp: a lowerer is required on the SQLite planner path (index "${this.indexName}" on table "${this.tableName}"). Pass the control adapter to createSqliteMigrationPlanner.`,
        {
          meta: { factory: this.factoryName, tableName: this.tableName, indexName: this.indexName },
        },
      );
    }
    const checks = indexExistsAst(this.indexName);
    const absent = await lowerer.lowerToExecuteRequest(checks.indexAbsent());
    const present = await lowerer.lowerToExecuteRequest(checks.indexPresent());
    return {
      id: this.operationId,
      label: this.label,
      summary: `Creates ${this.unique ? 'unique ' : ''}index ${this.indexName} on ${this.tableName}`,
      operationClass: 'additive',
      target: {
        id: 'sqlite',
        details: buildTargetDetails('index', this.indexName, this.tableName),
      },
      precheck: [
        step(
          `ensure index "${this.indexName}" is missing`,
          absent.sql,
          absent.params,
          expectAbsent(`index "${this.indexName}"`),
        ),
      ],
      execute: [
        step(
          `create index "${this.indexName}"`,
          buildCreateIndexSql(this.tableName, this.indexName, this.columns, this.unique),
        ),
      ],
      postcheck: [
        step(
          `verify index "${this.indexName}" exists`,
          present.sql,
          present.params,
          expectPresent(`index "${this.indexName}"`),
        ),
        indexDefinitionCheck(this.tableName, this.indexName, this.columns, this.unique),
      ],
    };
  }

  renderTypeScript(): string {
    return `this.createIndex({ table: ${jsonToTsSource(this.tableName)}, index: ${jsonToTsSource(this.indexName)}, columns: ${jsonToTsSource(this.columns.map(writtenIndexColumn))}${this.unique ? ', unique: true' : ''} })`;
  }

  override importRequirements(): readonly ImportRequirement[] {
    return [];
  }
}

export class DropIndexCall extends SqliteOpFactoryCallNode {
  readonly factoryName = 'dropIndex' as const;
  readonly operationClass = 'widening' as const;
  readonly tableName: string;
  readonly indexName: string;
  readonly label: string;

  constructor(tableName: string, indexName: string) {
    super();
    this.tableName = tableName;
    this.indexName = indexName;
    this.label = `Drop index ${indexName} on ${tableName}`;
    this.freeze();
  }

  /** The id of the operation this call lowers to. */
  get operationId(): string {
    return `dropIndex.${this.tableName}.${this.indexName}`;
  }

  async toOp(lowerer?: ExecuteRequestLowerer): Promise<Op> {
    if (lowerer === undefined) {
      throw sqliteError(
        'MIGRATION.SQLITE_CONTROL_STACK_MISSING',
        `DropIndexCall.toOp: a lowerer is required on the SQLite planner path (index "${this.indexName}" on table "${this.tableName}"). Pass the control adapter to createSqliteMigrationPlanner.`,
        {
          meta: { factory: this.factoryName, tableName: this.tableName, indexName: this.indexName },
        },
      );
    }
    const checks = indexExistsAst(this.indexName);
    const present = await lowerer.lowerToExecuteRequest(checks.indexPresent());
    const absent = await lowerer.lowerToExecuteRequest(checks.indexAbsent());
    return {
      id: this.operationId,
      label: `Drop index ${this.indexName} on ${this.tableName}`,
      summary: `Drops index ${this.indexName} on ${this.tableName} which is not in the contract`,
      operationClass: 'widening',
      target: {
        id: 'sqlite',
        details: buildTargetDetails('index', this.indexName, this.tableName),
      },
      precheck: [
        step(
          `ensure index "${this.indexName}" exists`,
          present.sql,
          present.params,
          expectPresent(`index "${this.indexName}"`),
        ),
      ],
      execute: [step(`drop index "${this.indexName}"`, buildDropIndexSql(this.indexName))],
      postcheck: [
        step(
          `verify index "${this.indexName}" is gone`,
          absent.sql,
          absent.params,
          expectAbsent(`index "${this.indexName}"`),
        ),
      ],
    };
  }

  renderTypeScript(): string {
    return `this.dropIndex({ table: ${jsonToTsSource(this.tableName)}, index: ${jsonToTsSource(this.indexName)} })`;
  }

  override importRequirements(): readonly ImportRequirement[] {
    return [];
  }
}

// ============================================================================
// Stored values
// ============================================================================

function replaceStoredValueSource(
  tableName: string,
  columnName: string,
  from: string,
  to: string,
  codec: StoredValueCodec | undefined,
  path: JsonPath | undefined,
): string {
  const opts = [
    `table: ${jsonToTsSource(tableName)}`,
    `column: ${jsonToTsSource(columnName)}`,
    ...pathSource(path),
    `from: ${from}`,
    `to: ${to}`,
    ...codecRefSource(codec),
  ];
  return `this.replaceStoredValue({ ${opts.join(', ')} })`;
}

function pathSource(path: JsonPath | undefined): readonly string[] {
  return path === undefined ? [] : [`path: ${jsonToTsSource(path.text)}`];
}

function storedValuePlace(
  path: JsonPath | undefined,
  tableName: string,
  columnName: string,
): string {
  return path === undefined
    ? `in column "${columnName}" of "${tableName}"`
    : `at path ${JSON.stringify(path.text)} in column "${columnName}" of "${tableName}"`;
}

/**
 * The path a stored value call acts at inside JSON: it ends at a member name or at a list
 * wildcard, and the value is compared as a JSON value, so it takes no codec.
 */
function requireValuePath(
  path: string | undefined,
  codec: StoredValueCodec | undefined,
  factory: string,
  tableName: string,
  columnName: string,
): JsonPath | undefined {
  if (path === undefined) return undefined;
  const location = columnCallLocation(tableName, columnName);
  const parsed = requirePath(path, factory, location);
  if (parsed.steps.length === 0) {
    refusedArgument(
      factory,
      location,
      'path',
      `path ${JSON.stringify(path)} does not end at a member name or a wildcard ([*] or .*)`,
    );
  }
  if (codec !== undefined) {
    refusedArgument(
      factory,
      location,
      'path',
      'path takes no codecRef: a value inside JSON is compared as a JSON value',
    );
  }
  return parsed;
}

function codecRefSource(codec: Pick<StoredValueCodec, 'codecRef'> | undefined): readonly string[] {
  return codec === undefined ? [] : [`codecRef: ${jsonToTsSource(codec.codecRef)}`];
}

function requireStoredValue(
  value: string | number,
  factory: string,
  tableName: string,
  columnName: string,
  argument: string,
): string | number {
  if (typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))) {
    return value;
  }
  const got: unknown = value;
  throw sqliteError(
    'CONTRACT.ARGUMENT_INVALID',
    `${factory}({ table: ${jsonToTsSource(tableName)}, column: ${jsonToTsSource(columnName)} }): ${argument} must be a string or a number; got ${typeof got === 'number' || got === undefined ? String(got) : JSON.stringify(got)}`,
    { meta: { what: `${factory} ${argument}` } },
  );
}

/** Changes one stored value of a column to another, in every row that holds it, or at a path inside the JSON of the column. */
export class ReplaceStoredValueCall extends SqliteOpFactoryCallNode {
  readonly factoryName = 'replaceStoredValue' as const;
  readonly operationClass = 'widening' as const;
  readonly tableName: string;
  readonly columnName: string;
  readonly from: string | number;
  readonly to: string | number;
  /** The column's codec, which writes `from` and `to` as the database stores them. */
  readonly codec: StoredValueCodec | undefined;
  /** The path inside the column's JSON at which the value is replaced, compared as a JSON value. */
  readonly path: JsonPath | undefined;
  readonly label: string;

  constructor(
    tableName: string,
    columnName: string,
    from: string | number,
    to: string | number,
    codec?: StoredValueCodec,
    path?: string,
  ) {
    super();
    this.codec = codec;
    this.tableName = tableName;
    this.columnName = columnName;
    this.from = requireStoredValue(from, this.factoryName, tableName, columnName, 'from');
    this.to = requireStoredValue(to, this.factoryName, tableName, columnName, 'to');
    this.path = requireValuePath(path, codec, this.factoryName, tableName, columnName);
    this.label = `Replace value ${storedValueText(from)} with ${storedValueText(to)} ${storedValuePlace(this.path, tableName, columnName)}`;
    this.freeze();
  }

  async toOp(): Promise<Op> {
    if (this.path !== undefined) {
      return replaceStoredValueAtPath(
        this.tableName,
        this.columnName,
        this.from,
        this.to,
        this.path,
      );
    }
    return replaceStoredValue(
      this.tableName,
      this.columnName,
      await encodeStoredValue(this.from, this.codec),
      await encodeStoredValue(this.to, this.codec),
    );
  }

  renderTypeScript(): string {
    return replaceStoredValueSource(
      this.tableName,
      this.columnName,
      jsonToTsSource(this.from),
      jsonToTsSource(this.to),
      this.codec,
      this.path,
    );
  }

  override importRequirements(): readonly ImportRequirement[] {
    return [];
  }
}

/** Removes one stored value of a column by setting it to NULL in every row that holds it, or removes it at a path inside the JSON of the column. */
export class RemoveStoredValueCall extends SqliteOpFactoryCallNode {
  readonly factoryName = 'removeStoredValue' as const;
  readonly operationClass = 'destructive' as const;
  readonly tableName: string;
  readonly columnName: string;
  readonly value: string | number;
  /** The column's codec, which writes `value` as the database stores it. */
  readonly codec: StoredValueCodec | undefined;
  /** The enum value whose stored value is removed, which the check that fails while rows of a required column hold it names. */
  readonly enumValue: EnumValueCoordinateJson | undefined;
  /** The path inside the column's JSON at which the value is removed, compared as a JSON value. */
  readonly path: JsonPath | undefined;
  /** Whether the member at `path` takes JSON `null`; when it does not, the check fails while a row holds the value. */
  readonly nullable: boolean;
  readonly label: string;

  constructor(
    tableName: string,
    columnName: string,
    value: string | number,
    codec?: StoredValueCodec,
    enumValue?: EnumValueCoordinateJson,
    path?: string,
    nullable?: boolean,
  ) {
    super();
    this.codec = codec;
    this.enumValue = enumValue;
    this.tableName = tableName;
    this.columnName = columnName;
    this.value = requireStoredValue(value, this.factoryName, tableName, columnName, 'value');
    this.path = requireValuePath(path, codec, this.factoryName, tableName, columnName);
    if (nullable !== undefined && this.path === undefined) {
      refusedArgument(
        this.factoryName,
        columnCallLocation(tableName, columnName),
        'nullable',
        'nullable needs a path: a column says itself whether it takes NULL',
      );
    }
    this.nullable = nullable === true;
    this.label = `Remove value ${storedValueText(value)} ${this.path === undefined ? `from column "${columnName}" of "${tableName}"` : storedValuePlace(this.path, tableName, columnName)}`;
    this.freeze();
  }

  async toOp(): Promise<Op> {
    const mark =
      this.enumValue === undefined
        ? undefined
        : {
            enumValue: this.enumValue,
            value: this.value,
            ...(this.codec === undefined ? {} : { codecRef: this.codec.codecRef }),
          };
    if (this.path !== undefined) {
      return removeStoredValueAtPath(
        this.tableName,
        this.columnName,
        this.value,
        this.path,
        this.nullable,
        mark,
      );
    }
    return removeStoredValue(
      this.tableName,
      this.columnName,
      await encodeStoredValue(this.value, this.codec),
      mark,
    );
  }

  renderTypeScript(): string {
    const opts = [
      `table: ${jsonToTsSource(this.tableName)}`,
      `column: ${jsonToTsSource(this.columnName)}`,
      ...pathSource(this.path),
      `value: ${jsonToTsSource(this.value)}`,
      ...(this.nullable ? ['nullable: true'] : []),
      ...codecRefSource(this.codec),
      ...(this.enumValue === undefined ? [] : [`enumValue: ${jsonToTsSource(this.enumValue)}`]),
    ];
    return `this.removeStoredValue({ ${opts.join(', ')} })`;
  }

  override importRequirements(): readonly ImportRequirement[] {
    return [];
  }
}

/** Deletes the rows whose column holds one stored value. */
export class DeleteRowsCall extends SqliteOpFactoryCallNode {
  readonly factoryName = 'deleteRows' as const;
  readonly operationClass = 'destructive' as const;
  readonly tableName: string;
  readonly columnName: string;
  readonly value: string | number;
  /** The column's codec, which writes `value` as the database stores it. */
  readonly codec: StoredValueCodec | undefined;
  /** The tables whose rows reference the deleted rows through a foreign key that cascades, deleted first. */
  readonly cascade: readonly CascadingForeignKey[];
  readonly label: string;

  constructor(
    tableName: string,
    columnName: string,
    value: string | number,
    codec?: StoredValueCodec,
    cascade: readonly CascadingForeignKey[] = [],
  ) {
    super();
    this.codec = codec;
    this.tableName = tableName;
    this.columnName = columnName;
    this.value = requireStoredValue(value, this.factoryName, tableName, columnName, 'value');
    this.cascade = cascade.map((foreignKey) =>
      requireCascade(foreignKey, this.factoryName, columnCallLocation(tableName, columnName)),
    );
    this.label = deleteRowsLabel(tableName, columnName, value, this.cascade);
    this.freeze();
  }

  async toOp(): Promise<Op> {
    return deleteRows(
      this.tableName,
      this.columnName,
      await encodeStoredValue(this.value, this.codec),
      this.cascade,
    );
  }

  renderTypeScript(): string {
    const opts = [
      `table: ${jsonToTsSource(this.tableName)}`,
      `column: ${jsonToTsSource(this.columnName)}`,
      `value: ${jsonToTsSource(this.value)}`,
      ...codecRefSource(this.codec),
      ...(this.cascade.length === 0 ? [] : [`cascade: ${jsonToTsSource(this.cascade)}`]),
    ];
    return `this.deleteRows({ ${opts.join(', ')} })`;
  }

  override importRequirements(): readonly ImportRequirement[] {
    return [];
  }
}

function requireCascade(
  foreignKey: CascadingForeignKey,
  factory: string,
  location: readonly string[],
): CascadingForeignKey {
  const { columns, references } = foreignKey;
  return columns.length > 0 && columns.length === references.length
    ? { table: foreignKey.table, columns: [...columns], references: [...references] }
    : refusedArgument(
        factory,
        location,
        'cascade',
        `cascade of table ${JSON.stringify(foreignKey.table)} must name as many columns as references, and at least one`,
      );
}

// ============================================================================
// Stored keys
// ============================================================================

function columnCallLocation(tableName: string, columnName: string): readonly string[] {
  return [`table: ${jsonToTsSource(tableName)}`, `column: ${jsonToTsSource(columnName)}`];
}

function refusedArgument(
  factory: string,
  location: readonly string[],
  argument: string,
  why: string,
): never {
  throw sqliteError('CONTRACT.ARGUMENT_INVALID', `${factory}({ ${location.join(', ')} }): ${why}`, {
    meta: { what: `${factory} ${argument}` },
  });
}

function requirePath(text: string, factory: string, location: readonly string[]): JsonPath {
  const parsed = parseJsonPath(text);
  return parsed.ok ? parsed.value : refusedArgument(factory, location, 'path', parsed.failure);
}

function requireKeyPath(text: string, factory: string, location: readonly string[]): JsonKeyPath {
  return (
    keyPathOf(requirePath(text, factory, location)) ??
    refusedArgument(
      factory,
      location,
      'path',
      `path ${JSON.stringify(text)} does not end at a member name, the key the operation acts on`,
    )
  );
}

/** Renames the key at the end of a JSON path, in every object of a column the path reaches. */
export class RenameStoredKeyCall extends SqliteOpFactoryCallNode {
  readonly factoryName = 'renameStoredKey' as const;
  readonly operationClass = 'widening' as const;
  readonly tableName: string;
  readonly columnName: string;
  readonly path: JsonKeyPath;
  readonly to: string;
  readonly label: string;

  constructor(tableName: string, columnName: string, path: string, to: string) {
    super();
    const location = columnCallLocation(tableName, columnName);
    this.tableName = tableName;
    this.columnName = columnName;
    this.path = requireKeyPath(path, this.factoryName, location);
    if (typeof to !== 'string' || to === this.path.key) {
      refusedArgument(
        this.factoryName,
        location,
        'to',
        `to must be a key other than ${JSON.stringify(this.path.key)}; got ${JSON.stringify(to)}`,
      );
    }
    this.to = to;
    this.label = `Rename key "${this.path.key}" to "${to}" ${keyPlace(this.path, tableName, columnName)}`;
    this.freeze();
  }

  toOp(): Op {
    return renameStoredKey(this.tableName, this.columnName, this.path, this.to);
  }

  renderTypeScript(): string {
    const opts = [
      ...columnCallLocation(this.tableName, this.columnName),
      `path: ${jsonToTsSource(this.path.path.text)}`,
      `to: ${jsonToTsSource(this.to)}`,
    ];
    return `this.renameStoredKey({ ${opts.join(', ')} })`;
  }

  override importRequirements(): readonly ImportRequirement[] {
    return [];
  }
}

/** Removes the key at the end of a JSON path, from every object of a column the path reaches. */
export class RemoveStoredKeyCall extends SqliteOpFactoryCallNode {
  readonly factoryName = 'removeStoredKey' as const;
  readonly operationClass = 'destructive' as const;
  readonly tableName: string;
  readonly columnName: string;
  readonly path: JsonKeyPath;
  readonly label: string;

  constructor(tableName: string, columnName: string, path: string) {
    super();
    this.tableName = tableName;
    this.columnName = columnName;
    this.path = requireKeyPath(path, this.factoryName, columnCallLocation(tableName, columnName));
    this.label = `Remove key "${this.path.key}" ${keyPlace(this.path, tableName, columnName)}`;
    this.freeze();
  }

  toOp(): Op {
    return removeStoredKey(this.tableName, this.columnName, this.path);
  }

  renderTypeScript(): string {
    const opts = [
      ...columnCallLocation(this.tableName, this.columnName),
      `path: ${jsonToTsSource(this.path.path.text)}`,
    ];
    return `this.removeStoredKey({ ${opts.join(', ')} })`;
  }

  override importRequirements(): readonly ImportRequirement[] {
    return [];
  }
}

function requireJsonValue(
  value: JsonValue,
  factory: string,
  location: readonly string[],
): JsonValue {
  const text: string | undefined = JSON.stringify(value);
  return text === undefined
    ? refusedArgument(factory, location, 'value', 'value must be a JSON value; got undefined')
    : value;
}

function requireFillValue(
  value: JsonValue,
  field: StoredKeyFillField | undefined,
  factory: string,
  location: readonly string[],
): JsonValue {
  const json = requireJsonValue(value, factory, location);
  const problem = fillValueProblem(json, field);
  return problem === undefined ? json : refusedArgument(factory, location, 'value', problem);
}

/**
 * The operation of a fill whose value is an unfilled placeholder: a promise that rejects with
 * `MIGRATION.UNFILLED_PLACEHOLDER`, whose meta names the operation it stands for, so that a plan can
 * list it before the user fills the value.
 */
function unfilledFillOperation(slot: string, standsFor: Op): Promise<never> {
  const unfilled = errorUnfilledPlaceholder(slot);
  const operation = Promise.reject(
    new CliStructuredError(unfilled.code, unfilled.message, {
      ...ifDefined('why', unfilled.why),
      ...ifDefined('fix', unfilled.fix),
      meta: {
        slot,
        operation: {
          id: standsFor.id,
          label: standsFor.label,
          operationClass: standsFor.operationClass,
        },
      },
    }),
  );
  operation.catch(() => undefined);
  return operation;
}

/**
 * Sets the key at the end of a JSON path to a value, in every object of a column the path reaches that lacks it or holds JSON `null` there. An unfilled value is a placeholder the user fills in `migration.ts`; until then the call lowers to no operation.
 */
export class FillStoredKeyCall extends SqliteOpFactoryCallNode {
  readonly factoryName = 'fillStoredKey' as const;
  readonly operationClass = 'widening' as const;
  readonly tableName: string;
  readonly columnName: string;
  readonly path: JsonKeyPath;
  readonly value: JsonValue | UnfilledValue;
  /** The value object field the key holds, which must take `value`. */
  readonly field: StoredKeyFillField | undefined;
  readonly label: string;

  constructor(
    tableName: string,
    columnName: string,
    path: string,
    value: JsonValue | UnfilledValue,
    field?: StoredKeyFillField,
  ) {
    super();
    const location = columnCallLocation(tableName, columnName);
    this.tableName = tableName;
    this.columnName = columnName;
    this.path = requireKeyPath(path, this.factoryName, location);
    const keyProblem = fillKeyProblem({ key: this.path.key, path: this.path.path.text }, field);
    if (keyProblem !== undefined) refusedArgument(this.factoryName, location, 'field', keyProblem);
    this.field = field;
    this.value =
      value instanceof UnfilledValue
        ? value
        : requireFillValue(value, field, this.factoryName, location);
    this.label = `Fill key "${this.path.key}" ${keyPlace(this.path, tableName, columnName)}`;
    this.freeze();
  }

  toOp(): Op | Promise<Op> {
    if (this.value instanceof UnfilledValue) {
      return unfilledFillOperation(
        this.value.slot,
        fillStoredKey(this.tableName, this.columnName, this.path, 'null'),
      );
    }
    return fillStoredKey(this.tableName, this.columnName, this.path, JSON.stringify(this.value));
  }

  renderTypeScript(): string {
    const value =
      this.value instanceof UnfilledValue
        ? `placeholder(${jsonToTsSource(this.value.slot)})`
        : jsonToTsSource(this.value);
    const opts = [
      ...columnCallLocation(this.tableName, this.columnName),
      `path: ${jsonToTsSource(this.path.path.text)}`,
      `value: ${value}`,
      ...(this.field === undefined ? [] : [`field: ${jsonToTsSource(this.field.text)}`]),
    ];
    return `this.fillStoredKey({ ${opts.join(', ')} })`;
  }

  override importRequirements(): readonly ImportRequirement[] {
    return this.value instanceof UnfilledValue
      ? [{ moduleSpecifier: MIGRATION_MODULE, symbol: 'placeholder' }]
      : [];
  }
}

// ============================================================================
// Data transform
// ============================================================================

/**
 * A planner-generated data-transform stub. The current default strategy
 * (`nullabilityTighteningBackfillStrategy`) emits one of these with a
 * backfill-flavored `id`/`label` when the policy allows `'data'` and the
 * contract tightens a column's nullability, but the op itself is generic —
 * any future strategy that needs a placeholder data step can construct one
 * with its own id/label.
 *
 * `toOp()` always rejects with `MIGRATION.UNFILLED_PLACEHOLDER`: the planner cannot lower a stubbed
 * transform to a runtime op — the user must edit the rendered
 * `migration.ts` and re-emit.
 */
export class DataTransformCall extends SqliteOpFactoryCallNode {
  readonly factoryName = 'dataTransform' as const;
  readonly operationClass = 'data' as const;
  readonly id: string;
  readonly label: string;
  readonly tableName: string;
  readonly columnName: string;
  /** The slot the user fills with the statement that fills the column: `<Model.field>:run`. */
  readonly slot: string;

  constructor(id: string, label: string, tableName: string, columnName: string, slot: string) {
    super();
    this.id = id;
    this.label = label;
    this.tableName = tableName;
    this.columnName = columnName;
    this.slot = slot;
    this.freeze();
  }

  toOp(_lowerer?: Lowerer): Promise<Op> {
    return unfilledPlaceholderOperation(this.label);
  }

  renderTypeScript(): string {
    const slot = this.slot;
    return [
      'dataTransform({',
      `  id: ${jsonToTsSource(this.id)},`,
      `  label: ${jsonToTsSource(this.label)},`,
      `  table: ${jsonToTsSource(this.tableName)},`,
      `  description: ${jsonToTsSource(`Backfill NULL ${this.columnName} values in ${this.tableName}`)},`,
      `  run: () => placeholder(${jsonToTsSource(slot)}),`,
      '})',
    ].join('\n');
  }

  override importRequirements(): readonly ImportRequirement[] {
    return [
      { moduleSpecifier: MIGRATION_MODULE, symbol: this.factoryName },
      { moduleSpecifier: MIGRATION_MODULE, symbol: 'placeholder' },
    ];
  }
}

// ============================================================================
// Raw SQL
// ============================================================================

/**
 * Laundered pre-built operation. Mirrors Postgres's `RawSqlCall`: wraps an
 * already-materialized `SqlMigrationPlanOperation` (typically produced by a
 * SQL-family helper or a codec lifecycle hook) so the planner can carry it
 * alongside structured call IR. `toOp()` returns the stored op unchanged;
 * `renderTypeScript()` emits `rawSql({...})` with the op serialized as a
 * JSON literal — round-tripping requires every field on the op to be
 * JSON-serializable (no closures).
 */
export class RawSqlCall extends SqliteOpFactoryCallNode {
  readonly factoryName = 'rawSql' as const;
  readonly operationClass: MigrationOperationClass;
  readonly label: string;
  readonly op: Op;

  constructor(op: Op) {
    super();
    this.op = op;
    this.label = op.label;
    this.operationClass = op.operationClass;
    this.freeze();
  }

  toOp(_lowerer?: Lowerer): Op {
    return this.op;
  }

  renderTypeScript(): string {
    return `rawSql(${jsonToTsSource(this.op)})`;
  }
}

const VIEW_CHANGE_VERBS = { create: 'Create', replace: 'Replace', drop: 'Drop' } as const;

/**
 * The step of one view, whose SQL the user writes: Prisma never writes DDL for a view. It is an ordinary `rawSql` operation with a placeholder for each statement, because the driver runs only the first statement of a string. It has no postcheck: a check that the view exists would skip the step where it replaces a view.
 */
export class ViewSqlCall extends SqliteOpFactoryCallNode {
  readonly factoryName = 'rawSql' as const;
  readonly operationClass: 'additive' | 'widening';
  readonly label: string;
  readonly viewName: string;
  readonly change: 'create' | 'replace' | 'drop';
  /** What the comment above the step says. */
  readonly comment: string;

  constructor(input: {
    readonly viewName: string;
    readonly change: 'create' | 'replace' | 'drop';
    readonly comment: string;
  }) {
    super();
    this.viewName = input.viewName;
    this.change = input.change;
    this.operationClass = input.change === 'create' ? 'additive' : 'widening';
    this.label = `${VIEW_CHANGE_VERBS[input.change]} view "${input.viewName}"`;
    this.comment = input.comment;
    this.freeze();
  }

  get #id(): string {
    return `view.${quoteIdentifier(this.viewName)}`;
  }

  get #statements(): readonly { readonly description: string; readonly slot: string }[] {
    const name = quoteIdentifier(this.viewName);
    const drop = { description: `Drop view ${name}`, slot: `the SQL that drops view ${name}` };
    const create = {
      description: `Create view ${name}`,
      slot: `the SQL that creates view ${name}`,
    };
    if (this.change === 'create') return [create];
    return this.change === 'drop' ? [drop] : [drop, create];
  }

  toOp(_lowerer?: Lowerer): Promise<Op> {
    const [first] = this.#statements;
    const unfilled = errorUnfilledPlaceholder(first?.slot ?? this.label);
    const operation = Promise.reject(
      new CliStructuredError(unfilled.code, unfilled.message, {
        ...ifDefined('why', unfilled.why),
        ...ifDefined('fix', unfilled.fix),
        meta: {
          ...unfilled.meta,
          operation: {
            id: this.#id,
            label: this.label,
            operationClass: this.operationClass,
          },
        },
      }),
    );
    operation.catch(() => undefined);
    return operation;
  }

  renderTypeScript(): string {
    return [
      ...this.comment.split(/\r\n|[\n\r\u2028\u2029]/).map((line) => `// ${line}`.trimEnd()),
      'rawSql({',
      `  id: ${jsonToTsSource(this.#id)},`,
      `  label: ${jsonToTsSource(this.label)},`,
      `  operationClass: ${jsonToTsSource(this.operationClass)},`,
      "  target: { id: 'sqlite' },",
      '  precheck: [],',
      '  execute: [',
      ...this.#statements.map(
        ({ description, slot }) =>
          `    { description: ${jsonToTsSource(description)}, sql: placeholder(${jsonToTsSource(slot)}) },`,
      ),
      '  ],',
      '  postcheck: [],',
      '})',
    ].join('\n');
  }

  override importRequirements(): readonly ImportRequirement[] {
    return ['rawSql', 'placeholder'].map((symbol) => ({
      moduleSpecifier: MIGRATION_MODULE,
      symbol,
    }));
  }
}

// ============================================================================
// Union
// ============================================================================

export type SqliteOpFactoryCall =
  | CreateTableCall
  | DropTableCall
  | RecreateTableCall
  | RenameTableCall
  | RenameColumnCall
  | AddColumnCall
  | DropColumnCall
  | CreateIndexCall
  | DropIndexCall
  | ReplaceStoredValueCall
  | RemoveStoredValueCall
  | RenameStoredKeyCall
  | RemoveStoredKeyCall
  | FillStoredKeyCall
  | DeleteRowsCall
  | DataTransformCall
  | RawSqlCall;

type RenderedSources<T> = { readonly [K in keyof T]-?: string | undefined };

function definedSourceEntries(
  sources: Readonly<Record<string, string | undefined>>,
): readonly (readonly [key: string, source: string])[] {
  return Object.entries(sources).flatMap(([key, source]) =>
    source === undefined ? [] : [[key, source] as const],
  );
}

function renderIfDefined(value: unknown): string | undefined {
  return value === undefined ? undefined : jsonToTsSource(value);
}

function renderColumnSpec(column: SqliteColumnSpec, sql: SqlTextSources): string {
  const sources: RenderedSources<SqliteColumnSpec> = {
    name: jsonToTsSource(column.name),
    typeSql: jsonToTsSource(column.typeSql),
    default: column.default === undefined ? undefined : renderSpecDefault(column.default, sql),
    codecRef: renderIfDefined(column.codecRef),
    nullable: jsonToTsSource(column.nullable),
    inlineAutoincrementPrimaryKey: renderIfDefined(column.inlineAutoincrementPrimaryKey),
  };
  return tsObjectSource(definedSourceEntries(sources));
}

function renderTableSpec(table: SqliteTableSpec, sql: SqlTextSources): string {
  const sources: RenderedSources<SqliteTableSpec> = {
    columns: tsArraySource(table.columns.map((column) => renderColumnSpec(column, sql))),
    primaryKey: renderIfDefined(table.primaryKey),
    uniques: renderIfDefined(table.uniques),
    foreignKeys: renderIfDefined(table.foreignKeys),
  };
  return tsObjectSource(definedSourceEntries(sources));
}

function renderSpecDefault(columnDefault: ColumnDefault, sql: SqlTextSources): string {
  if (columnDefault.kind === 'literal') return jsonToTsSource(columnDefault);
  if (columnDefault.kind !== 'function') {
    const later: FutureCase = columnDefault.kind;
    throw new InvariantError(`A column default has the kind "${later}".`);
  }
  const sources: RenderedSources<typeof columnDefault> = {
    kind: jsonToTsSource(columnDefault.kind),
    expression: sql.source(columnDefault.expression),
  };
  return tsObjectSource(definedSourceEntries(sources));
}

function renderPostcheck(postcheck: RecreatePostcheck): string {
  if ('sql' in postcheck) {
    const sources: RenderedSources<typeof postcheck> = {
      description: jsonToTsSource(postcheck.description),
      sql: tsQuotedTextSource(postcheck.sql),
      requiredColumn:
        postcheck.requiredColumn === undefined
          ? undefined
          : jsonToTsSource(postcheck.requiredColumn),
    };
    return tsObjectSource(definedSourceEntries(sources));
  }
  const sources: RenderedSources<typeof postcheck> = {
    description: jsonToTsSource(postcheck.description),
    columnDefault: jsonToTsSource(postcheck.columnDefault),
  };
  return tsObjectSource(definedSourceEntries(sources));
}
