import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import {
  AndExpr,
  type AnyExpression,
  type AnyFromSource,
  type AnyQueryAst,
  BinaryExpr,
  CaseExpr,
  ColumnRef,
  JoinAst,
  ListExpression,
  LiteralExpr,
  NullCheckExpr,
  ProjectionItem,
  SelectAst,
  SubqueryExpr,
  TableSource,
} from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import type { SqlQueryPlan } from '@internal/sql-relational-core/plan';
import { resolveUniqueKeyColumnSets } from './collection-contract';
import { joinIncludes } from './join-includes';
import { isRepeatable } from './repeatable';
import { conjunctsOf, pinsUniqueKey } from './statement-graph/unique-condition';
import { hasIndexStartingWithAny } from './table-indexes';
import { combineWhereExprs } from './where-utils';

/** Names that no column of the user has: raw SQL in the select may write `user_id` without its table, which a joined column of that name would make ambiguous. */
const COUNT = '__prisma_count';
const keyName = (index: number) => `__prisma_key_${index}`;

type Context = Pick<
  ExecutionContext<Contract<SqlStorage>>,
  'contract' | 'databaseIndexesForeignKeys'
>;

/** Gives the plan of a select that orders by a subquery an `optimizeAst` that joins the counts. */
export function withJoinedOrderByCounts<Row>(
  context: Context,
  plan: SqlQueryPlan<Row>,
): SqlQueryPlan<Row> {
  const { ast } = plan;
  const ordersBySubquery =
    ast.kind === 'select' &&
    (ast.orderBy?.some(({ expr }) => expr.kind === 'subquery') ||
      ast.projection.some(({ expr }) => expr.kind === 'subquery'));
  return ordersBySubquery
    ? Object.freeze({
        ...plan,
        optimizeAst: (sent: AnyQueryAst) => {
          const sorted = joinOrderByCounts(context, sent);
          return sorted.kind === 'select' ? joinIncludes(context, sorted) : sorted;
        },
      })
    : plan;
}

/**
 * Rewrites a select that orders by a count of related rows. The database would run the correlated subquery, and without an index read the whole related table, for each row. Instead the rows of all keys are counted in one grouped query, which the select joins. The subquery stays where an index of the contract makes it cheap.
 */
export function joinOrderByCounts(context: Context, ast: AnyQueryAst): AnyQueryAst {
  if (ast.kind !== 'select' || !hasNoLockOrGrouping(ast)) return ast;
  if (ast.from?.kind !== 'table-source' || pinsOneRow(context, ast.from, ast.where)) return ast;
  if (ast.where !== undefined && !isRepeatable(rowsOf(ast, []))) return ast;
  const joined: Array<{ readonly name: string; readonly count: CorrelatedCount }> = [];
  const orderBy = ast.orderBy?.map((item) => {
    const count =
      item.expr.kind === 'subquery'
        ? splitCorrelatedCount(context, item.expr.query, ast)
        : undefined;
    if (count === undefined) return item;
    const name = `__prisma_counts_${joined.length}`;
    joined.push({ name, count });
    const value = ColumnRef.of(name, COUNT);
    return item.withExpr(
      CaseExpr.of([{ condition: NullCheckExpr.isNull(value), value: LiteralExpr.of(0) }], value),
    );
  });
  if (orderBy === undefined || joined.length === 0) return ast;
  return new SelectAst({
    ...ast,
    from: ast.from,
    commonTableExpressions: joined.map(({ name, count }) => ({
      name,
      query: selectCountsByOuterKey(count, ast),
    })),
    joins: [
      ...(ast.joins ?? []),
      ...joined.map(({ name, count }) =>
        JoinAst.left(TableSource.named(name), keyEquals(name, count.outerKey)),
      ),
    ],
    orderBy,
  });
}

/** Neither a `WITH` clause, a lock, `DISTINCT` nor `GROUP BY`: a lock without tables can't cover the side of an outer join that may be empty, and the others limit what an order may name. */
function hasNoLockOrGrouping(ast: SelectAst): boolean {
  return (
    ast.commonTableExpressions === undefined &&
    ast.locking === undefined &&
    ast.distinct === undefined &&
    ast.distinctOn === undefined &&
    ast.groupBy === undefined
  );
}

function pinsOneRow(
  { contract }: Context,
  { alias, name, namespaceId }: TableSource,
  where: AnyExpression | undefined,
): boolean {
  return (
    namespaceId !== undefined &&
    pinsUniqueKey(
      contract,
      { alias: alias ?? name, storage: { namespaceId, tableName: name } },
      where,
    )
  );
}

interface CorrelatedCount {
  /** The select that counts, without the condition that relates its rows to the outer row. */
  readonly countSelect: SelectAst;
  /** The condition that relates its rows to the outer row. */
  readonly relates: AndExpr;
  readonly outerKey: readonly ColumnRef[];
  readonly outerTable: TableSource;
}

/** Splits a subquery that counts the rows related to one outer row. `undefined` if it reads the outer row in any other way, if an index finds the related rows, or if several outer rows can have the same key. */
function splitCorrelatedCount(
  context: Context,
  query: SelectAst,
  outer: SelectAst,
): CorrelatedCount | undefined {
  const [count, ...others] = query.projection;
  const counts = count?.expr.kind === 'aggregate' && count.expr.fn === 'count';
  const pages = query.limit !== undefined || query.offset !== undefined;
  if (!counts || others.length > 0 || pages || !hasNoLockOrGrouping(query) || query.having)
    return undefined;
  const ownAliases = aliasesOf(query);
  const outerAliases = aliasesOf(outer);
  if ([...ownAliases].some((alias) => outerAliases.has(alias))) return undefined;

  const key: ColumnRef[] = [];
  const outerKey: ColumnRef[] = [];
  const related: AnyExpression[] = [];
  const conditions: AnyExpression[] = [];
  for (const condition of conjunctsOf(query.where)) {
    const pair = keyPair(condition, ownAliases, outerAliases);
    if (pair === undefined) {
      conditions.push(condition);
    } else {
      related.push(condition);
      key.push(pair.own);
      outerKey.push(pair.outer);
    }
  }
  const table = tableOf(query, key);
  const outerTable = tableOf(outer, outerKey);
  if (table?.namespaceId === undefined || outerTable?.namespaceId === undefined) return undefined;
  const { contract } = context;
  const columns = outerKey.map(({ column }) => column);
  const oneOuterRowPerKey = resolveUniqueKeyColumnSets(
    contract,
    outerTable.namespaceId,
    outerTable.name,
  ).some((unique) => unique.every((column) => columns.includes(column)));
  const indexed = hasIndexStartingWithAny(
    context,
    { namespaceId: table.namespaceId, tableName: table.name },
    key.map(({ column }) => column),
  );
  if (indexed || !oneOuterRowPerKey) return undefined;

  const countSelect = query.withWhere(combineWhereExprs(conditions));
  return mayReadOuterRow(countSelect, outerAliases)
    ? undefined
    : { countSelect, relates: AndExpr.of(related), outerKey, outerTable };
}

/**
 * Joins the related rows to the outer table by the relation's own condition, and counts them by the key of the outer row. Grouping by the related key would be faster, but it may take `a` and `A` for one key where the relation doesn't, or for two where the relation takes them for one.
 */
function selectCountsByOuterKey(count: CorrelatedCount, outer: SelectAst): SelectAst {
  const { countSelect, relates, outerKey, outerTable } = count;
  return countSelect
    .withJoins([...(countSelect.joins ?? []), JoinAst.inner(outerTable, relates)])
    .withProjection([
      ...keysAs(outerKey),
      ...countSelect.projection.map(({ expr }) => ProjectionItem.of(COUNT, expr)),
    ])
    .withWhere(
      combineWhereExprs([
        ...(countSelect.where === undefined ? [] : [countSelect.where]),
        ...(outer.where === undefined ? [] : [keyInOuterRows(outerKey, outer)]),
      ]),
    )
    .withGroupBy(outerKey);
}

const keysAs = (key: readonly ColumnRef[]) =>
  key.map((column, i) => ProjectionItem.of(keyName(i), column));

const keyEquals = (table: string, outerKey: readonly ColumnRef[]) =>
  AndExpr.of(outerKey.map((column, i) => BinaryExpr.eq(ColumnRef.of(table, keyName(i)), column)));

function keyInOuterRows(outerKey: readonly ColumnRef[], outer: SelectAst): AnyExpression {
  const [first] = outerKey;
  const key = outerKey.length === 1 && first !== undefined ? first : ListExpression.of(outerKey);
  return BinaryExpr.in(key, SubqueryExpr.of(rowsOf(outer, keysAs(outerKey))));
}

/** The rows of `select` before it orders and pages them. */
function rowsOf(
  { from, joins, where }: SelectAst,
  projection: readonly ProjectionItem[],
): SelectAst {
  return new SelectAst({
    ...(from === undefined ? {} : { from }),
    joins,
    projection,
    where,
    orderBy: undefined,
    distinct: undefined,
    distinctOn: undefined,
    groupBy: undefined,
    having: undefined,
    limit: undefined,
    offset: undefined,
    locking: undefined,
  });
}

/** The columns of a condition that relates rows, which the ORM writes with the related column on the left. The order matters to SQLite, which compares by the collation of the left one. */
function keyPair(
  condition: AnyExpression,
  own: ReadonlySet<string>,
  outer: ReadonlySet<string>,
): { readonly own: ColumnRef; readonly outer: ColumnRef } | undefined {
  if (condition.kind !== 'binary' || condition.op !== 'eq') return undefined;
  const { left, right } = condition;
  if (left.kind !== 'column-ref' || right.kind !== 'column-ref') return undefined;
  return own.has(left.table) && outer.has(right.table) ? { own: left, outer: right } : undefined;
}

/** The one table that has all columns of `key`. */
function tableOf(select: SelectAst, key: readonly ColumnRef[]): TableSource | undefined {
  const [first] = key;
  if (first === undefined || key.some(({ table }) => table !== first.table)) return undefined;
  const source = sourcesOf(select).find((candidate) => aliasOf(candidate) === first.table);
  return source?.kind === 'table-source' ? source : undefined;
}

/** Raw SQL and a column named without its table may mean a column of the outer row, or become ambiguous once the outer table is joined. */
function mayReadOuterRow(select: SelectAst, outer: ReadonlySet<string>): boolean {
  if (select.collectColumnRefs().some(({ table }) => outer.has(table))) return true;
  let namesNoTable = false;
  const found = <Expr>(expr: Expr) => {
    namesNoTable = true;
    return expr;
  };
  select.rewrite({ rawExpr: found, identifierRef: found });
  return namesNoTable;
}

function sourcesOf({ from, joins = [] }: SelectAst): readonly AnyFromSource[] {
  return [...(from === undefined ? [] : [from]), ...joins.map(({ source }) => source)];
}

function aliasOf(source: AnyFromSource): string | undefined {
  return source.kind === 'table-source' ? (source.alias ?? source.name) : source.alias;
}

function aliasesOf(select: SelectAst): ReadonlySet<string> {
  return new Set(sourcesOf(select).flatMap((source) => aliasOf(source) ?? []));
}
