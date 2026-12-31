import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import {
  ColumnRef,
  type DerivedTableSource,
  type ProjectionExpr,
  type SelectAst,
  type TableSource,
} from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import { resolveRowIdentityColumns, uniqueStructuresOf } from './collection-contract';
import { pinsOneRow } from './order-by-count';
import {
  aliasesOf,
  aliasOf,
  type KeyPair,
  keyPair,
  namesColumnsWithoutTable,
  sourcesOf,
} from './select-sources';
import { conjunctsOf } from './statement-graph/unique-condition';
import { storageTableForContract } from './storage-resolution';
import { hasIndexStartingWithAny } from './table-indexes';

type Context = Pick<
  ExecutionContext<Contract<SqlStorage>>,
  'contract' | 'databaseIndexesForeignKeys'
>;

/** The columns of a parent row that its related rows carry along, so that they can be put back. */
export interface ParentKey {
  /** The first `identity` columns name one row. The others are only compared by the relation. */
  readonly columns: readonly ColumnRef[];
  readonly identity: number;
}

/** An include whose rows are read for all parents at once. */
export interface RelatedRows {
  readonly kind: 'rows';
  /** The select that finds the rows of one parent. */
  readonly rows: SelectAst;
  /** The name under which the include aggregates `rows`. An include without one is itself the select that finds them. */
  readonly rowsAlias: string | undefined;
  readonly value: ProjectionExpr;
  readonly parentKey: ParentKey;
  /** Whether each parent has a limit or an offset of its own. */
  readonly limited: boolean;
  readonly nested: JoinableIncludes;
}

/** A `combine()` include, of which at least one branch is read for all parents at once. */
export interface CombinedBranches {
  readonly kind: 'combine';
  readonly value: ProjectionExpr;
  /** The branches by their alias. One without `include` keeps its subquery. */
  readonly branches: ReadonlyMap<
    string,
    { readonly select: SelectAst; readonly include: JoinableInclude | undefined }
  >;
}

export type JoinableInclude = RelatedRows | CombinedBranches;

/** Includes that are read for all parents at once, by the alias of their column. */
export type JoinableIncludes = ReadonlyMap<string, JoinableInclude>;

/**
 * The includes of a select that are worth reading for all its rows at once: those whose related rows no index of the contract finds, and those that have such an include below them. All others keep their subquery, and so does each that this code can't take apart.
 */
export function joinableIncludesOf(context: Context, parent: SelectAst): JoinableIncludes {
  const oneParent = readsOneRow(context, parent);
  return new Map(
    parent.projection.flatMap(({ alias, expr }) => {
      const include =
        expr.kind === 'subquery'
          ? joinableInclude(context, expr.query, parent, oneParent)
          : undefined;
      return include === undefined ? [] : [[alias, include] as const];
    }),
  );
}

/** For one row, a subquery reads the related table once as well. */
function readsOneRow(context: Context, { from, where, limit }: SelectAst): boolean {
  return limit === 1 || (from?.kind === 'table-source' && pinsOneRow(context, from, where));
}

function joinableInclude(
  context: Context,
  query: SelectAst,
  parent: SelectAst,
  oneParent: boolean,
): JoinableInclude | undefined {
  const [item, ...others] = query.projection;
  if (item === undefined || others.length > 0 || !onlySelects(query)) return undefined;
  const { from, joins = [], where } = query;
  if (from?.kind !== 'derived-table-source')
    return relatedRows(context, query, undefined, item.expr, parent, oneParent, query);
  if (where !== undefined) return undefined;
  return joins.length === 0
    ? relatedRows(context, from.query, from.alias, item.expr, parent, oneParent, query)
    : combinedBranches(context, query, item.expr, parent, oneParent);
}

function onlySelects(query: SelectAst): boolean {
  return (
    isRowsLevel(query) &&
    query.distinctOn === undefined &&
    query.orderBy === undefined &&
    !isLimited(query)
  );
}

function isRowsLevel(select: SelectAst): boolean {
  return (
    select.commonTableExpressions === undefined &&
    select.locking === undefined &&
    select.groupBy === undefined &&
    select.having === undefined &&
    select.distinct === undefined
  );
}

const isLimited = ({ limit, offset }: SelectAst) => limit !== undefined || offset !== undefined;

function combinedBranches(
  context: Context,
  query: SelectAst,
  value: ProjectionExpr,
  parent: SelectAst,
  oneParent: boolean,
): CombinedBranches | undefined {
  const branches = new Map<
    string,
    { readonly select: SelectAst; readonly include: JoinableInclude | undefined }
  >();
  for (const source of sourcesOf(query)) {
    if (source.kind !== 'derived-table-source') return undefined;
    const include = joinableInclude(context, source.query, parent, oneParent);
    branches.set(source.alias, { select: source.query, include });
  }
  return [...branches.values()].some(({ include }) => include !== undefined)
    ? { kind: 'combine', value, branches }
    : undefined;
}

function relatedRows(
  context: Context,
  rows: SelectAst,
  rowsAlias: string | undefined,
  value: ProjectionExpr,
  parent: SelectAst,
  oneParent: boolean,
  include: SelectAst,
): RelatedRows | undefined {
  const levels = levelsOf(rows);
  const tables = levels.at(-1);
  if (tables === undefined || !levels.every(isRowsLevel)) return undefined;
  const own = aliasesOf(tables);
  const parents = aliasesOf(parent);
  const pairs = conjunctsOf(tables.where).flatMap(
    (condition) => keyPair(condition, own, parents) ?? [],
  );
  const indexed = isIndexed(context, tables, pairs);
  if (indexed === undefined) return undefined;
  const nested: JoinableIncludes =
    rowsAlias === undefined ? new Map() : joinableIncludesOf(context, rows);
  const limited = levels.some(isLimited);
  if (nested.size === 0 && (indexed || limited || oneParent)) return undefined;
  if (limited && !context.contract.requiredCapabilities.includes('db.lateral')) return undefined;
  if (namesColumnsWithoutTable(include) || outerColumns(include) !== pairs.length) return undefined;
  const parentKey = parentKeyOf(
    context,
    parent,
    pairs.map(({ outer }) => outer),
  );
  return parentKey && { kind: 'rows', rows, rowsAlias, value, parentKey, limited, nested };
}

/** The select itself and those that it reads its rows from, down to the one that reads tables. */
function levelsOf(select: SelectAst): readonly SelectAst[] {
  const { from, joins } = select;
  return from?.kind === 'derived-table-source' && joins === undefined
    ? [select, ...levelsOf(from.query)]
    : [select];
}

/** Whether an index finds the related rows, or `undefined` if their columns don't belong to one table. */
function isIndexed(
  context: Context,
  select: SelectAst,
  pairs: readonly KeyPair[],
): boolean | undefined {
  const [first] = pairs;
  const table = sourcesOf(select).find((source) => aliasOf(source) === first?.own.table);
  if (table?.kind !== 'table-source' || table.namespaceId === undefined) return undefined;
  if (pairs.some(({ own }) => own.table !== first?.own.table)) return undefined;
  return hasIndexStartingWithAny(
    context,
    { namespaceId: table.namespaceId, tableName: table.name },
    pairs.map(({ own }) => own.column),
  );
}

/** How many columns of rows around it a select reads. */
function outerColumns(select: SelectAst): number {
  const inside = new Set<string>();
  select.rewrite({
    select: (query) => {
      for (const alias of aliasesOf(query)) inside.add(alias);
      return query;
    },
  });
  return select.collectColumnRefs().filter(({ table }) => !inside.has(table)).length;
}

/**
 * The columns that the relation compares, if they are unique. Otherwise the key of the parent row, with those columns: two values that differ to the relation, such as `a` and `A`, may be equal to the database when it groups them.
 */
function parentKeyOf(
  { contract }: Context,
  parent: SelectAst,
  compared: readonly ColumnRef[],
): ParentKey | undefined {
  const [first] = compared;
  if (first === undefined || compared.some(({ table }) => table !== first.table)) return undefined;
  const source = sourcesOf(parent).find((candidate) => aliasOf(candidate) === first.table);
  if (source === undefined || source.kind === 'function-source') return undefined;
  const base = baseTable(source);
  if (base?.namespaceId === undefined) return undefined;
  const { namespaceId, name } = base;
  const columns = [...new Set(compared.map(({ column }) => column))];
  const unique = uniqueStructuresOf(contract, namespaceId, name).some(
    (structure) =>
      (structure.kind === 'key' || (structure.kind === 'index' && !structure.partial)) &&
      structure.columns.every((column) => columns.includes(column)),
  );
  const identity = unique ? columns : resolveRowIdentityColumns(contract, namespaceId, name);
  const names = [...new Set([...identity, ...columns])];
  const table = storageTableForContract(contract, namespaceId, name);
  const usable = names.every((column) => !table.columns[column]?.many && hasColumn(source, column));
  return identity.length > 0 && usable
    ? {
        columns: names.map((column) => ColumnRef.of(first.table, column)),
        identity: identity.length,
      }
    : undefined;
}

function baseTable(source: TableSource | DerivedTableSource): TableSource | undefined {
  if (source.kind === 'table-source') return source;
  const { from } = source.query;
  return from === undefined || from.kind === 'function-source' ? undefined : baseTable(from);
}

/** Whether the source has the column of its table under the column's own name. */
function hasColumn(source: TableSource | DerivedTableSource, column: string): boolean {
  if (source.kind === 'table-source') return true;
  const { from } = source.query;
  return (
    source.query.projection.some(
      ({ alias, expr }) => alias === column && expr.kind === 'column-ref' && expr.column === column,
    ) &&
    from !== undefined &&
    from.kind !== 'function-source' &&
    hasColumn(from, column)
  );
}
