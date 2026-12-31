import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import {
  AndExpr,
  type AnyExpression,
  type AnyQueryAst,
  BinaryExpr,
  CaseExpr,
  ColumnRef,
  type CommonTableExpression,
  DerivedTableSource,
  JoinAst,
  JsonArrayAggExpr,
  LiteralExpr,
  NativeJsonValueProjection,
  NullCheckExpr,
  OrderByItem,
  OrExpr,
  ProjectionItem,
  SelectAst,
  SubqueryExpr,
  TableSource,
  WindowFuncExpr,
} from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import { ifDefined } from '@internal/utils/defined';
import {
  type JoinableInclude,
  type JoinableIncludes,
  joinableIncludesOf,
  type ParentKey,
  type RelatedRows,
} from './include-tree';
import { conjunctsOf } from './statement-graph/unique-condition';
import { combineWhereExprs } from './where-utils';

/** Names that no column of the user has. */
const VALUE = '__prisma_value';
const keyName = (index: number) => `__prisma_key_${index}`;
const orderName = (index: number) => `__prisma_order_${index}`;

/**
 * Rewrites a select with includes that no index of the contract makes cheap. The database would run the correlated subquery of such an include, and read the whole related table, for each row. Instead the rows of the select go into a `WITH` query, one grouped query finds the related rows of them all, and the select joins the two. Includes below it are read in the same way, from the rows above them.
 */
export function joinIncludes(
  context: Pick<ExecutionContext<Contract<SqlStorage>>, 'contract' | 'databaseIndexesForeignKeys'>,
  ast: AnyQueryAst,
): AnyQueryAst {
  if (ast.kind !== 'select' || ast.from === undefined) return ast;
  if (ast.locking !== undefined || ast.groupBy !== undefined || ast.distinct !== undefined)
    return ast;
  const includes = joinableIncludesOf(context, ast);
  if (includes.size === 0) return ast;
  const { commonTableExpressions = [], orderBy = [], limit, offset, distinctOn } = ast;
  const orderDecidesRows = [limit, offset, distinctOn].some((clause) => clause !== undefined);
  const rows = new SelectAst({
    ...ast,
    from: ast.from,
    commonTableExpressions: undefined,
    orderBy: orderDecidesRows ? ast.orderBy : undefined,
  });
  const queries = new WithQueries();
  const { select, name } = queries.joinValues(rows, includes, {
    hidden: orderBy.map(({ expr }, i) => ProjectionItem.of(orderName(i), expr)),
  });
  return new SelectAst({
    ...select,
    from: TableSource.named(name),
    commonTableExpressions: [...commonTableExpressions, ...queries.all],
    orderBy: orderBy.map((item, i) => item.withExpr(ColumnRef.of(name, orderName(i)))),
  });
}

interface JoinedValues {
  /** The rows of the `WITH` query `name`, with the value of each include joined to them. */
  readonly select: SelectAst;
  readonly name: string;
}

/** The distinct parents of an include: a `WITH` query, and its key columns under the names that the related rows carry. */
interface Parents {
  readonly table: TableSource;
  readonly key: readonly ProjectionItem[];
}

/** The `WITH` queries of one statement, in an order in which each reads only those before it. */
class WithQueries {
  readonly all: CommonTableExpression[] = [];
  #count = 0;

  /** Adds a `WITH` query of `rows` without their `includes`, and one for the values of each include. With `each`, `rows` is read for every one of these parents. */
  joinValues(
    rows: SelectAst,
    includes: JoinableIncludes,
    options: { readonly hidden?: readonly ProjectionItem[]; readonly each?: Parents } = {},
  ): JoinedValues {
    const name = `__prisma_rows_${this.#count++}`;
    const added = [...(options.hidden ?? [])];
    const joins: JoinAst[] = [];
    const joined: Array<{
      readonly include: RelatedRows;
      readonly values: string;
      readonly key: readonly ColumnRef[];
    }> = [];
    const readFromRows = (expr: AnyExpression) => {
      const alias = `__prisma_column_${added.length}`;
      added.push(ProjectionItem.of(alias, expr));
      return ColumnRef.of(name, alias);
    };
    const valueOfInclude = (include: JoinableInclude): AnyExpression => {
      if (include.kind === 'combine') {
        const values = new Map(
          [...include.branches].map(([alias, branch]) => [
            alias,
            branch.include === undefined
              ? readFromRows(SubqueryExpr.of(branch.select))
              : valueOfInclude(branch.include),
          ]),
        );
        return include.value.rewrite({ columnRef: (ref) => values.get(ref.table) ?? ref });
      }
      const key = include.parentKey.columns.map(readFromRows);
      const values = `__prisma_related_${this.#count++}`;
      joined.push({ include, values, key });
      const sameRow = key
        .slice(0, include.parentKey.identity)
        .map((column, i) => BinaryExpr.eq(ColumnRef.of(values, keyName(i)), column));
      joins.push(JoinAst.left(TableSource.named(values), AndExpr.of(sameRow)));
      return CaseExpr.of(
        [
          {
            condition: NullCheckExpr.isNull(ColumnRef.of(values, keyName(0))),
            value: valueWithoutRows(include),
          },
        ],
        ColumnRef.of(values, VALUE),
      );
    };

    const columns = [...(options.each?.key ?? []), ...rows.projection];
    const projection = columns.map(({ alias, codec }) => {
      const include = includes.get(alias);
      const value = include === undefined ? ColumnRef.of(name, alias) : valueOfInclude(include);
      return ProjectionItem.of(alias, value, codec);
    });
    const query = rows.withProjection([
      ...rows.projection.filter(({ alias }) => !includes.has(alias)),
      ...added,
    ]);
    this.all.push({
      name,
      query: options.each === undefined ? query : readForEach(options.each, query),
    });
    for (const { include, values, key } of joined) this.#addValues(include, values, key);
    return {
      name,
      select: SelectAst.from(TableSource.named(name)).withProjection(projection).withJoins(joins),
    };
  }

  /** Adds the `WITH` query that has the value of an include for each of its parents, by the parent's key. */
  #addValues(include: RelatedRows, name: string, keyInRows: readonly ColumnRef[]): void {
    const { rows, rowsAlias, value, parentKey, limited, nested } = include;
    const parents = this.#addParents(`${name}_parents`, keyInRows);
    const key = parents.key;
    if (rowsAlias === undefined) {
      const query = readForAll(parents, rows, parentKey)
        .withProjection([...key, ProjectionItem.of(VALUE, value)])
        .withGroupBy(columnsOf(key));
      this.all.push({ name, query });
      return;
    }
    const related = limited
      ? this.joinValues(toParents(parents, rows, parentKey), nested, { each: parents }).select
      : this.#withNested(readForAll(parents, rows, parentKey), nested);
    const keyOfRows = key.map(({ alias }) =>
      ProjectionItem.of(alias, ColumnRef.of(rowsAlias, alias)),
    );
    this.all.push({
      name,
      query: SelectAst.from(DerivedTableSource.as(rowsAlias, related))
        .withProjection([...keyOfRows, ProjectionItem.of(VALUE, value)])
        .withGroupBy(columnsOf(keyOfRows)),
    });
  }

  #withNested(related: SelectAst, nested: JoinableIncludes): SelectAst {
    return nested.size === 0 ? related : this.joinValues(related, nested).select;
  }

  /** The distinct parents: one row can stand below several others, and its related rows would be found once for each. */
  #addParents(name: string, keyInRows: readonly ColumnRef[]): Parents {
    const [first] = keyInRows;
    const columns = keyInRows.map((column, i) => ProjectionItem.of(keyName(i), column));
    this.all.push({
      name,
      query: SelectAst.from(TableSource.named(first?.table ?? name))
        .withProjection(columns)
        .withDistinct(),
      expectFewRows: true,
    });
    return {
      table: TableSource.named(name),
      key: columns.map(({ alias }) => ProjectionItem.of(alias, ColumnRef.of(name, alias))),
    };
  }
}

function columnsOf(items: readonly ProjectionItem[]): readonly ColumnRef[] {
  return items.flatMap(({ expr }) => (expr.kind === 'column-ref' ? [expr] : []));
}

/** Replaces the columns that a select of one parent reads from it by those of `parents`. */
function toParents(parents: Parents, select: SelectAst, parentKey: ParentKey): SelectAst {
  return select.rewrite({ columnRef: (ref) => columnOfParents(parents, parentKey, ref) ?? ref });
}

function columnOfParents(
  { key }: Parents,
  { columns }: ParentKey,
  ref: ColumnRef,
): ColumnRef | undefined {
  const index = columns.findIndex(
    ({ table, column }) => table === ref.table && column === ref.column,
  );
  return columnsOf(key)[index];
}

/** The rows that `select` finds for one parent, for all parents by a join, with the key of the parent as further columns. */
function readForAll(parents: Parents, select: SelectAst, parentKey: ParentKey): SelectAst {
  if (select.from?.kind === 'derived-table-source') {
    const { alias, query } = select.from;
    return select
      .withFrom(DerivedTableSource.as(alias, readForAll(parents, query, parentKey)))
      .withOrderBy([])
      .withProjection([
        ...parents.key.map((key) => ProjectionItem.of(key.alias, ColumnRef.of(alias, key.alias))),
        ...select.projection,
      ]);
  }
  const relates: AnyExpression[] = [];
  const conditions: AnyExpression[] = [];
  for (const condition of conjunctsOf(select.where)) {
    const column =
      condition.kind === 'binary' && condition.right.kind === 'column-ref'
        ? columnOfParents(parents, parentKey, condition.right)
        : undefined;
    if (condition.kind === 'binary' && column !== undefined)
      relates.push(new BinaryExpr(condition.op, condition.left, column));
    else conditions.push(condition);
  }
  const key = columnsOf(parents.key);
  const { distinctOn = [], orderBy = [] } = select;
  const keyFirst = distinctOn.length > 0;
  return select
    .withJoins([...(select.joins ?? []), JoinAst.inner(parents.table, AndExpr.of(relates))])
    .withWhere(combineWhereExprs(conditions))
    .withProjection([
      ...parents.key,
      ...select.projection.map((item) =>
        item.expr.kind === 'window-func'
          ? ProjectionItem.of(item.alias, numberedForEach(key, item.expr), item.codec)
          : item,
      ),
    ])
    .withDistinctOn(keyFirst ? [...key, ...distinctOn] : [])
    .withOrderBy(keyFirst ? [...key.map((column) => OrderByItem.asc(column)), ...orderBy] : []);
}

function numberedForEach(
  key: readonly ColumnRef[],
  { fn, args, partitionBy = [], orderBy }: WindowFuncExpr,
): WindowFuncExpr {
  return new WindowFuncExpr({
    fn,
    args,
    partitionBy: [...key, ...partitionBy],
    ...ifDefined('orderBy', orderBy),
  });
}

/** The rows of `select`, read for each parent by itself, so that it can stop at the limit. */
function readForEach({ table, key }: Parents, select: SelectAst): SelectAst {
  const alias = '__prisma_limited';
  return SelectAst.from(table)
    .withJoins([JoinAst.inner(DerivedTableSource.as(alias, select), AndExpr.true(), true)])
    .withProjection([
      ...key,
      ...select.projection.map((item) =>
        ProjectionItem.of(item.alias, ColumnRef.of(alias, item.alias), item.codec),
      ),
    ]);
}

/** What an include gives a parent without related rows: an empty array, or its aggregate over no rows. */
function valueWithoutRows({ rows, rowsAlias, value }: RelatedRows): AnyExpression {
  if (value.kind === 'json-array-agg') {
    const none = SelectAst.noFrom()
      .withProjection([ProjectionItem.of(VALUE, LiteralExpr.of(null))])
      .withWhere(OrExpr.false());
    const alias = '__prisma_none';
    const column = new NativeJsonValueProjection(ColumnRef.of(alias, VALUE));
    return SubqueryExpr.of(
      SelectAst.from(DerivedTableSource.as(alias, none)).withProjection([
        ProjectionItem.of(VALUE, JsonArrayAggExpr.of(column, value.onEmpty)),
      ]),
    );
  }
  const none = findNothing(rows);
  const query =
    rowsAlias === undefined ? none : SelectAst.from(DerivedTableSource.as(rowsAlias, none));
  return SubqueryExpr.of(query.withProjection([ProjectionItem.of(VALUE, value)]));
}

function findNothing(select: SelectAst): SelectAst {
  return select.from?.kind === 'derived-table-source'
    ? select.withFrom(DerivedTableSource.as(select.from.alias, findNothing(select.from.query)))
    : select.withWhere(OrExpr.false());
}
