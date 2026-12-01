import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import {
  type AnyExpression,
  assertColumnsInScope,
  BinaryExpr,
  CaseExpr,
  ColumnRef,
  DefaultValueExpr,
  DeleteAst,
  ExistsExpr,
  InsertAst,
  InsertOnConflict,
  JoinAst,
  ParamRef,
  ProjectionItem,
  SelectAst,
  UpdateAst,
} from '@internal/sql-relational-core/ast';
import { codecRefForStorageColumn } from '@internal/sql-relational-core/codec-descriptor-registry';
import { isExpression } from '@internal/sql-relational-core/expression';
import { ifDefined } from '@internal/utils/defined';
import { InternalError } from '@internal/utils/internal-error';
import { getColumnsReadOnTable, resolvePrimaryKeyColumns } from './collection-contract';
import type { CollectionTables } from './collection-tables';
import { ormError } from './orm-errors';
import { buildPrimaryKeyJoinOn } from './query-plan-source';
import { storageTableForContract } from './storage-resolution';
import type { AliasedTable } from './table-scope';
import { paramRefForStorageColumn } from './where-binding';
import { combineWhereExprs } from './where-utils';

export function projectTableColumn(
  contract: Contract<SqlStorage>,
  target: AliasedTable,
  column: string,
): ProjectionItem {
  const { namespaceId, tableName } = target.storage;
  return ProjectionItem.of(
    column,
    target.column(column),
    codecRefForStorageColumn(contract.storage, namespaceId, tableName, column),
  );
}

export function projectTableColumns(
  contract: Contract<SqlStorage>,
  target: AliasedTable,
  columns: readonly string[],
): ReadonlyArray<ProjectionItem> {
  return columns.map((column) => projectTableColumn(contract, target, column));
}

export function returningProjection(
  contract: Contract<SqlStorage>,
  modelName: string,
  target: AliasedTable,
  returningColumns: readonly string[] | undefined,
): ReadonlyArray<ProjectionItem> {
  const { namespaceId, tableName } = target.storage;
  const columns =
    returningColumns && returningColumns.length > 0
      ? [...returningColumns]
      : getColumnsReadOnTable(contract, namespaceId, modelName, tableName);

  return projectTableColumns(contract, target, columns);
}

function toParamAssignments(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  tableName: string,
  values: Readonly<Record<string, unknown>>,
): {
  readonly assignments: Record<string, ParamRef>;
} {
  const assignments: Record<string, ParamRef> = {};

  const table = storageTableForContract(contract, namespaceId, tableName);

  for (const [column, value] of Object.entries(values)) {
    if (!Object.hasOwn(table.columns, column)) {
      throw ormError('ORM.COLUMN_UNKNOWN', `Unknown column "${column}" in table "${tableName}"`, {
        meta: { namespaceId, tableName, column },
      });
    }
    const codec = codecRefForStorageColumn(contract.storage, namespaceId, tableName, column);
    assignments[column] = ParamRef.of(value, {
      name: column,
      ...ifDefined('codec', codec),
    });
  }

  return { assignments };
}

function normalizeInsertRows(
  contract: Contract<SqlStorage>,
  namespaceId: string,
  tableName: string,
  rows: readonly Record<string, unknown>[],
): {
  readonly rows: ReadonlyArray<Record<string, ParamRef | DefaultValueExpr>>;
} {
  if (rows.length === 0) {
    throw new InternalError('normalizeInsertRows requires at least one row');
  }

  const orderedColumns: string[] = [];
  const seenColumns = new Set<string>();

  for (const row of rows) {
    for (const column of Object.keys(row)) {
      if (seenColumns.has(column)) {
        continue;
      }
      seenColumns.add(column);
      orderedColumns.push(column);
    }
  }

  const table = storageTableForContract(contract, namespaceId, tableName);

  const normalizedRows = rows.map((row) => {
    if (orderedColumns.length === 0) {
      return {};
    }

    const normalizedRow: Record<string, ParamRef | DefaultValueExpr> = {};
    for (const column of orderedColumns) {
      if (Object.hasOwn(row, column)) {
        if (!Object.hasOwn(table.columns, column)) {
          throw ormError(
            'ORM.COLUMN_UNKNOWN',
            `Unknown column "${column}" in table "${tableName}"`,
            { meta: { namespaceId, tableName, column } },
          );
        }
        const codec = codecRefForStorageColumn(contract.storage, namespaceId, tableName, column);
        normalizedRow[column] = ParamRef.of(row[column], {
          name: column,
          ...ifDefined('codec', codec),
        });
        continue;
      }
      normalizedRow[column] = new DefaultValueExpr();
    }
    return normalizedRow;
  });

  return { rows: normalizedRows };
}

/**
 * Ask the database to skip rows that collide with a unique constraint.
 * An empty `columns` list means every unique constraint on the table.
 */
export interface InsertConflictSkip {
  readonly columns: readonly string[];
}

export interface VariantGuard {
  readonly column: string;
  readonly value: string;
}

export interface InsertConflictLink {
  readonly columns: readonly string[];
  readonly targeted: boolean;
  readonly link: readonly string[];
  readonly guard: VariantGuard | undefined;
}

export type InsertConflict = InsertConflictSkip | InsertConflictLink;

function conflictClause(
  contract: Contract<SqlStorage>,
  target: AliasedTable,
  conflict: InsertConflict | undefined,
): InsertOnConflict | undefined {
  if (!conflict) return undefined;
  if ('link' in conflict) {
    const columns = conflict.targeted ? conflict.columns : [];
    return InsertOnConflict.on(columns.map((column) => target.column(column))).doUpdateSet(
      linkAssignments(contract, target, conflict),
    );
  }
  if (conflict.columns.length === 0) return InsertOnConflict.doNothing();
  return InsertOnConflict.on(conflict.columns.map((column) => target.column(column))).doNothing();
}

function linkAssignments(
  contract: Contract<SqlStorage>,
  target: AliasedTable,
  { columns: [first], link, guard }: InsertConflictLink,
): Readonly<Record<string, AnyExpression>> {
  if (link.length === 0 && first !== undefined) {
    return { [first]: target.column(first) };
  }
  const proposed = (column: string): AnyExpression =>
    guard === undefined
      ? ColumnRef.of('excluded', column)
      : CaseExpr.of(
          [
            {
              condition: BinaryExpr.eq(
                target.column(guard.column),
                paramRefForStorageColumn(contract, target.storage, guard.column, guard.value),
              ),
              value: ColumnRef.of('excluded', column),
            },
          ],
          target.column(column),
        );
  return Object.fromEntries(link.map((column) => [column, proposed(column)]));
}

export function insertAst(
  contract: Contract<SqlStorage>,
  target: AliasedTable,
  rows: readonly Record<string, unknown>[],
  conflict: InsertConflict | undefined,
): InsertAst {
  const { namespaceId, tableName } = target.storage;
  const { rows: normalizedRows } = normalizeInsertRows(contract, namespaceId, tableName, rows);
  return InsertAst.into(target.tableSource(contract))
    .withRows(normalizedRows)
    .withOnConflict(conflictClause(contract, target, conflict));
}

function stripUndefinedValues(row: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (value !== undefined) {
      result[key] = value;
    }
  }
  return result;
}

export function countMutationWhere(
  contract: Contract<SqlStorage>,
  tables: CollectionTables,
  filters: readonly AnyExpression[],
  variantValue: string | undefined,
): AnyExpression | undefined {
  const variantTable = variantValue === undefined ? undefined : tables.variants.get(variantValue);
  if (variantTable === undefined) {
    return combineWhereExprs(filters);
  }

  const { root } = tables;
  const pkColumns = resolvePrimaryKeyColumns(
    contract,
    root.storage.namespaceId,
    root.storage.tableName,
  );
  const rootCopy = tables.scope.copy().aliasTable(root.storage);
  const correlation = pkColumns.map((column) =>
    BinaryExpr.eq(rootCopy.column(column), root.column(column)),
  );
  const where = combineWhereExprs([...correlation, ...filters]);
  let subquery = SelectAst.from(rootCopy.tableSource(contract))
    .withProjection(pkColumns.map((column) => ProjectionItem.of(column, rootCopy.column(column))))
    .withJoins([
      JoinAst.inner(
        variantTable.tableSource(contract),
        buildPrimaryKeyJoinOn(rootCopy, variantTable, pkColumns),
      ),
    ]);

  if (where) {
    subquery = subquery.withWhere(where);
  }

  return ExistsExpr.exists(subquery);
}

// Groups rows by their set of present columns so each group can be emitted as a single INSERT statement. Groups are created in input order — rows with the same signature that are non-adjacent produce separate groups. This is deliberate: preserving insertion order ensures autogenerated/autoincrement columns are assigned in the same order as the caller's input.
export function groupRowsByColumnSignature(
  rows: readonly Record<string, unknown>[],
): ReadonlyArray<readonly Record<string, unknown>[]> {
  const groups: Array<Record<string, unknown>[]> = [];
  let currentKey = '';
  let currentGroup: Record<string, unknown>[] = [];

  for (const rawRow of rows) {
    const row = stripUndefinedValues(rawRow);
    const key = Object.keys(row).sort().join(',');
    if (key !== currentKey || currentGroup.length === 0) {
      if (currentGroup.length > 0) {
        groups.push(currentGroup);
      }
      currentKey = key;
      currentGroup = [row];
    } else {
      currentGroup.push(row);
    }
  }
  if (currentGroup.length > 0) {
    groups.push(currentGroup);
  }

  return groups;
}

export function upsertAst(
  contract: Contract<SqlStorage>,
  target: AliasedTable,
  createValues: Readonly<Record<string, unknown>>,
  conflictColumns: readonly string[],
  updateSet: Readonly<Record<string, AnyExpression>> | undefined,
): InsertAst {
  const { namespaceId, tableName } = target.storage;
  const createAssignments = toParamAssignments(contract, namespaceId, tableName, createValues);
  const conflictTarget = InsertOnConflict.on(
    conflictColumns.map((column) => target.column(column)),
  );
  return InsertAst.into(target.tableSource(contract))
    .withRows([createAssignments.assignments])
    .withOnConflict(
      updateSet === undefined ? conflictTarget.doNothing() : conflictTarget.doUpdateSet(updateSet),
    );
}

export function updateAssignments(
  contract: Contract<SqlStorage>,
  target: AliasedTable,
  values: Readonly<Record<string, unknown>>,
): Readonly<Record<string, AnyExpression>> {
  const { namespaceId, tableName } = target.storage;
  const table = storageTableForContract(contract, namespaceId, tableName);
  const assignments = Object.fromEntries(
    Object.entries(values).map(([column, value]): readonly [string, AnyExpression] => {
      const storageColumn = Object.hasOwn(table.columns, column)
        ? table.columns[column]
        : undefined;
      if (storageColumn === undefined) {
        throw ormError('ORM.COLUMN_UNKNOWN', `Unknown column "${column}" in table "${tableName}"`, {
          meta: { namespaceId, tableName, column },
        });
      }
      const codec = codecRefForStorageColumn(contract.storage, namespaceId, tableName, column);
      if (!isExpression(value)) {
        return [column, ParamRef.of(value, { name: column, ...ifDefined('codec', codec) })];
      }
      const source = value.returnType;
      if (
        source.codecId !== codec?.codecId ||
        (source.nullable && !storageColumn.nullable) ||
        (source.many ?? source.codec?.many ?? false) !== Boolean(storageColumn.many) ||
        (storageColumn.many &&
          !storageColumn.many.elementNullable &&
          source.elementNullable !== false)
      ) {
        throw ormError(
          'ORM.ARGUMENT_INVALID',
          `Update expression is incompatible with column "${column}"`,
          {
            meta: { namespaceId, tableName, column, expected: codec, actual: source },
          },
        );
      }
      return [column, value.buildAst()];
    }),
  );
  assertColumnsInScope(UpdateAst.table(target.tableSource(contract)).withSet(assignments));
  return assignments;
}

export function updateAst(
  contract: Contract<SqlStorage>,
  tables: CollectionTables,
  setValues: Readonly<Record<string, unknown>>,
  where: AnyExpression | undefined,
): UpdateAst {
  const { root } = tables;
  const assignments = updateAssignments(contract, root, setValues);
  return UpdateAst.table(root.tableSource(contract)).withSet(assignments).withWhere(where);
}

export function deleteAst(
  contract: Contract<SqlStorage>,
  tables: CollectionTables,
  where: AnyExpression | undefined,
): DeleteAst {
  return DeleteAst.from(tables.root.tableSource(contract)).withWhere(where);
}
