import type { CodecRef } from '@internal/framework-components/codec';
import {
  type AnyExpression,
  BinaryExpr,
  ColumnRef,
  type DeleteAst,
  FunctionSource,
  ListExpression,
  OrExpr,
  ParamRef,
  ProjectionItem,
  SelectAst,
  SubqueryExpr,
  type UpdateAst,
} from '@internal/sql-relational-core/ast';
import { ifDefined } from '@internal/utils/defined';
import { hasContractCapability } from '../collection-contract';
import { combineWhereExprs } from '../where-utils';
import type { FilterData, KeyMatch } from './filter-data';
import type { JunctionFilterData } from './junction-filter-data';
import type { Executed, OutputsOf, Run } from './node';
import { type Requires, requirementUnmet } from './requires';
import { executeStatement, rowsResult } from './run-statement';
import type { StateEdge } from './state';

export type Filtered = { filter: FilterData[]; state: StateEdge[]; requires: Requires[] };

export type Linked = Filtered & { link: JunctionFilterData[] };

export const filteredSlots = { filter: 'list', state: 'list', requires: 'list' } as const;

export const linkedSlots = {
  filter: 'list',
  link: 'list',
  state: 'list',
  requires: 'list',
} as const;

type FilteredInputs = Pick<OutputsOf<Filtered>, 'filter' | 'requires'> &
  Partial<Pick<OutputsOf<Linked>, 'link'>>;

export function executeFiltered(
  ast: SelectAst | UpdateAst | DeleteAst,
  inputs: FilteredInputs,
  run: Run,
): Executed {
  const filter = inputs.filter ?? [];
  const link = inputs.link ?? [];
  if (requirementUnmet(inputs.requires)) {
    return rowsResult([]);
  }
  if (filter.length === 0 && link.length === 0) {
    return executeStatement(ast, run);
  }
  if ([...filter, ...link].some((rows) => rows.length === 0)) {
    return rowsResult([]);
  }
  return executeStatement(
    ast.withWhere(
      filteredWhere(
        ast,
        filter,
        link,
        hasContractCapability(run.context.contract, 'db.scalarList'),
      ),
    ),
    run,
  );
}

export function filteredWhere(
  ast: SelectAst | UpdateAst | DeleteAst,
  filter: readonly (readonly KeyMatch[])[],
  link: readonly (readonly AnyExpression[])[],
  supportsKeyArrays = false,
): AnyExpression | undefined {
  return combineWhereExprs([
    ...(ast.where === undefined ? [] : [ast.where]),
    ...filter.map(
      (matches) =>
        (supportsKeyArrays ? keyListCondition(matches) : undefined) ??
        anyOf(matches.map(({ condition }) => condition)),
    ),
    ...link.map(anyOf),
  ]);
}

type KeyPart = {
  readonly column: ColumnRef;
  readonly codec: CodecRef;
  readonly name: string | undefined;
  readonly value: unknown;
};

/**
 * Binds the keys of one filter edge as one array parameter per key column, when the database has arrays and the edge has more than one row. A single row keeps its plain equality condition.
 */
function keyListCondition(matches: readonly KeyMatch[]): AnyExpression | undefined {
  if (matches.length < 2) return undefined;
  const firstMatch = matches[0];
  const first = firstMatch === undefined ? undefined : keyParts(firstMatch.condition);
  if (first === undefined) return undefined;
  const values: unknown[][] = first.map(() => []);
  for (const match of matches) {
    const parts = keyParts(match.condition);
    if (parts === undefined || parts.length !== first.length) return undefined;
    for (const [index, part] of parts.entries()) {
      const expected = first[index];
      const bucket = values[index];
      if (expected === undefined || bucket === undefined) return undefined;
      if (!sameColumn(part.column, expected.column) || !sameCodec(part.codec, expected.codec)) {
        return undefined;
      }
      bucket.push(part.value);
    }
  }
  const params: ParamRef[] = [];
  for (const [index, part] of first.entries()) {
    const bucket = values[index];
    if (part.codec.many === true || bucket === undefined) return undefined;
    params.push(
      ParamRef.of(bucket, {
        ...ifDefined('name', part.name),
        codec: { ...part.codec, many: true },
      }),
    );
  }
  if (first.length === 1) {
    const [onlyColumn] = first;
    const [onlyParam] = params;
    if (onlyColumn === undefined || onlyParam === undefined) return undefined;
    return BinaryExpr.in(onlyColumn.column, onlyParam);
  }
  const alias = '_prisma_keys';
  const columnNames = first.map(({ column }) => column.column);
  const source = FunctionSource.of('unnest', params, { alias, columnAliases: columnNames });
  const select = SelectAst.from(source).withProjection(
    columnNames.map((columnName) => ProjectionItem.of(columnName, ColumnRef.of(alias, columnName))),
  );
  return BinaryExpr.in(
    ListExpression.of(first.map(({ column }) => column)),
    SubqueryExpr.of(select),
  );
}

function keyParts(condition: AnyExpression): readonly KeyPart[] | undefined {
  const exprs = condition.kind === 'and' ? condition.exprs : [condition];
  if (exprs.length === 0) return undefined;
  const parts: KeyPart[] = [];
  for (const expr of exprs) {
    if (
      expr.kind !== 'binary' ||
      expr.op !== 'eq' ||
      expr.left.kind !== 'column-ref' ||
      expr.right.kind !== 'param-ref' ||
      expr.right.codec === undefined
    ) {
      return undefined;
    }
    parts.push({
      column: expr.left,
      codec: expr.right.codec,
      name: expr.right.name,
      value: expr.right.value,
    });
  }
  return parts;
}

function sameColumn(left: ColumnRef, right: ColumnRef): boolean {
  return left.table === right.table && left.column === right.column;
}

function sameCodec(left: CodecRef, right: CodecRef): boolean {
  return (
    left.codecId === right.codecId &&
    left.many === right.many &&
    JSON.stringify(left.typeParams) === JSON.stringify(right.typeParams)
  );
}

/** Any of the conditions: an `IN` list when each compares the same column with a parameter, else an `OR`. */
export function anyOf(conditions: readonly AnyExpression[]): AnyExpression {
  const [first, ...others] = conditions;
  if (first !== undefined && others.length === 0) {
    return first;
  }
  const column = sharedColumn(conditions);
  return column === undefined
    ? OrExpr.of(conditions)
    : BinaryExpr.in(
        column,
        ListExpression.of(
          conditions.flatMap((condition) => (isParamEq(condition) ? [condition.right] : [])),
        ),
      );
}

function isParamEq(
  condition: AnyExpression,
): condition is BinaryExpr & { readonly left: ColumnRef; readonly right: ParamRef } {
  return (
    condition.kind === 'binary' &&
    condition.op === 'eq' &&
    condition.left.kind === 'column-ref' &&
    condition.right.kind === 'param-ref'
  );
}

function sharedColumn(conditions: readonly AnyExpression[]): ColumnRef | undefined {
  const [first] = conditions;
  if (first === undefined || !isParamEq(first)) return undefined;
  const { table, column } = first.left;
  return conditions.every(
    (condition) =>
      isParamEq(condition) && condition.left.table === table && condition.left.column === column,
  )
    ? first.left
    : undefined;
}

export function withColumns(
  returned: readonly ProjectionItem[],
  columns: readonly ProjectionItem[],
): readonly ProjectionItem[] {
  const present = new Set(returned.map((item) => item.alias));
  return [...returned, ...columns.filter((column) => !present.has(column.alias))];
}
