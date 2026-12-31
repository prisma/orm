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
import { hasIndexFor } from './key-index';
import { isRepeatable } from './repeatable';
import { conjunctsOf, pinsUniqueKey } from './statement-graph/unique-condition';

/** The joined columns need names of their own: raw SQL in the select may name a column of its tables without the table. */
const COUNT_NAME = '__prisma_count';
const keyName = (index: number) => `__prisma_key_${index}`;

type Context = Pick<ExecutionContext<Contract<SqlStorage>>, 'contract' | 'foreignKeysAreIndexed'>;

export function withCountsReadOnce<Row>(
  context: Context,
  plan: SqlQueryPlan<Row>,
): SqlQueryPlan<Row> {
  const { ast } = plan;
  const ordersBySubquery =
    ast.kind === 'select' && ast.orderBy?.some(({ expr }) => expr.kind === 'subquery');
  return ordersBySubquery
    ? Object.freeze({ ...plan, fasterAst: (sent: AnyQueryAst) => readCountsOnce(context, sent) })
    : plan;
}

/**
 * Orders by a count of related rows without counting them for one row after another, where no index finds them: the rows of all keys are counted together, and the select joins the counts.
 */
export function readCountsOnce(context: Context, ast: AnyQueryAst): AnyQueryAst {
  if (ast.kind !== 'select' || !isPlainRead(ast) || readsOneRow(context, ast)) return ast;
  if (ast.where !== undefined && !isRepeatable(rowsOf(ast, []))) return ast;
  const outerAliases = aliasesOf(ast);
  const counts: Array<CountByKey & { readonly name: string }> = [];
  const orderBy = ast.orderBy?.map((item) => {
    const count =
      item.expr.kind === 'subquery' ? countByKey(item.expr.query, outerAliases) : undefined;
    if (count === undefined || hasIndexFor(context, count.table, count.columns)) return item;
    const name = `__prisma_counts_${counts.length}`;
    counts.push({ ...count, name });
    const value = ColumnRef.of(name, COUNT_NAME);
    return item.withExpr(
      CaseExpr.of([{ condition: NullCheckExpr.isNull(value), value: LiteralExpr.of(0) }], value),
    );
  });
  if (orderBy === undefined || counts.length === 0) return ast;
  return ast
    .withNamedQueries(counts.map((count) => ({ name: count.name, query: countsOf(count, ast) })))
    .withJoins([
      ...(ast.joins ?? []),
      ...counts.map(({ name, outerKey }) =>
        JoinAst.left(
          TableSource.named(name),
          allOf(outerKey.map((column, i) => BinaryExpr.eq(ColumnRef.of(name, keyName(i)), column))),
        ),
      ),
    ])
    .withOrderBy(orderBy);
}

/** A lock can't cover the nullable side of an outer join, and `distinct` and `groupBy` don't see a joined column. */
function isPlainRead(ast: SelectAst): boolean {
  return (
    ast.with === undefined &&
    ast.locking === undefined &&
    ast.distinct === undefined &&
    ast.distinctOn === undefined &&
    ast.groupBy === undefined
  );
}

function readsOneRow({ contract }: Context, { from, where }: SelectAst): boolean {
  if (from?.kind !== 'table-source' || from.namespaceId === undefined) return true;
  return pinsUniqueKey(
    contract,
    {
      alias: from.alias ?? from.name,
      storage: { namespaceId: from.namespaceId, tableName: from.name },
    },
    where,
  );
}

interface CountByKey {
  readonly related: SelectAst;
  readonly table: { readonly namespaceId: string; readonly tableName: string };
  readonly columns: readonly string[];
  readonly key: readonly ColumnRef[];
  readonly outerKey: readonly ColumnRef[];
}

/** Splits a subquery that counts the rows related to one outer row into the counted rows and the key that relates them. `undefined` if it reads the outer row in any other way. */
function countByKey(query: SelectAst, outerAliases: ReadonlySet<string>): CountByKey | undefined {
  const [count, ...others] = query.projection;
  const counts = count?.expr.kind === 'aggregate' && count.expr.fn === 'count';
  const pages = query.limit !== undefined || query.offset !== undefined;
  if (!counts || others.length > 0 || pages || !isPlainRead(query) || query.having)
    return undefined;
  const ownAliases = aliasesOf(query);
  if ([...ownAliases].some((alias) => outerAliases.has(alias))) return undefined;

  const key: ColumnRef[] = [];
  const outerKey: ColumnRef[] = [];
  const conditions: AnyExpression[] = [];
  for (const condition of conjunctsOf(query.where)) {
    const pair = keyPair(condition, ownAliases, outerAliases);
    if (pair === undefined) {
      conditions.push(condition);
    } else {
      key.push(pair.own);
      outerKey.push(pair.outer);
    }
  }
  const [first] = key;
  if (first === undefined || key.some(({ table }) => table !== first.table)) return undefined;
  const table = sourcesOf(query).find((source) => aliasOf(source) === first.table);
  if (table?.kind !== 'table-source' || table.namespaceId === undefined) return undefined;

  const related = query.withWhere(conditions.length === 0 ? undefined : allOf(conditions));
  if (mayReadOuterRow(related, outerAliases)) return undefined;
  return {
    related,
    table: { namespaceId: table.namespaceId, tableName: table.name },
    columns: key.map(({ column }) => column),
    key,
    outerKey,
  };
}

function countsOf({ related, key, outerKey }: CountByKey, outer: SelectAst): SelectAst {
  const [count] = related.projection;
  const keys = key.map((column, i) => ProjectionItem.of(keyName(i), column));
  const conditions = [
    ...(related.where === undefined ? [] : [related.where]),
    ...(outer.where === undefined ? [] : [isKeyOf(outer, key, outerKey)]),
  ];
  return related
    .withProjection([
      ...keys,
      ...(count === undefined ? [] : [ProjectionItem.of(COUNT_NAME, count.expr)]),
    ])
    .withWhere(conditions.length === 0 ? undefined : allOf(conditions))
    .withGroupBy(key);
}

function isKeyOf(
  outer: SelectAst,
  key: readonly ColumnRef[],
  outerKey: readonly ColumnRef[],
): AnyExpression {
  const rows = rowsOf(
    outer,
    outerKey.map((column, i) => ProjectionItem.of(keyName(i), column)),
  );
  const [first] = key;
  const left = key.length === 1 && first !== undefined ? first : ListExpression.of(key);
  return BinaryExpr.in(left, SubqueryExpr.of(rows));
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

function keyPair(
  condition: AnyExpression,
  own: ReadonlySet<string>,
  outer: ReadonlySet<string>,
): { readonly own: ColumnRef; readonly outer: ColumnRef } | undefined {
  if (condition.kind !== 'binary' || condition.op !== 'eq') return undefined;
  const { left, right } = condition;
  if (left.kind !== 'column-ref' || right.kind !== 'column-ref') return undefined;
  if (own.has(left.table) && outer.has(right.table)) return { own: left, outer: right };
  if (own.has(right.table) && outer.has(left.table)) return { own: right, outer: left };
  return undefined;
}

function mayReadOuterRow(select: SelectAst, outer: ReadonlySet<string>): boolean {
  if (select.collectColumnRefs().some(({ table }) => outer.has(table))) return true;
  let hasRawSql = false;
  select.rewrite({
    rawExpr: (expr) => {
      hasRawSql = true;
      return expr;
    },
  });
  return hasRawSql;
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

function allOf(conditions: readonly AnyExpression[]): AnyExpression {
  const [first] = conditions;
  return conditions.length === 1 && first !== undefined ? first : AndExpr.of(conditions);
}
