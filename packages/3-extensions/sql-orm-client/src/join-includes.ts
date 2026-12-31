import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import {
  AndExpr,
  type AnyExpression,
  type AnyFromSource,
  BinaryExpr,
  CaseExpr,
  ColumnRef,
  type CommonTableExpression,
  DerivedTableSource,
  FunctionCallExpr,
  FunctionSource,
  JoinAst,
  JsonArrayAggExpr,
  LiteralExpr,
  NativeJsonValueProjection,
  NullCheckExpr,
  OrderByItem,
  OrExpr,
  type ProjectionExpr,
  ProjectionItem,
  SelectAst,
  SubqueryExpr,
  TableSource,
  WindowFuncExpr,
} from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import { ifDefined } from '@internal/utils/defined';
import { resolveRowIdentityColumns, resolveUniqueKeyColumnSets } from './collection-contract';
import { conjunctsOf } from './statement-graph/unique-condition';
import { hasIndexStartingWithAny } from './table-indexes';
import { combineWhereExprs } from './where-utils';

const VALUE = '__prisma_value';
const keyName = (index: number) => `__prisma_key_${index}`;

type Context = Pick<
  ExecutionContext<Contract<SqlStorage>>,
  'contract' | 'databaseIndexesForeignKeys'
>;

/** The columns of a parent row by which its related rows are put back. */
interface ParentKey {
  /** The first `identity` columns name one parent row; the others are what the relation compares. */
  readonly columns: readonly ColumnRef[];
  readonly identity: number;
}

/** An include that is read for all parents at once. `rows` is the select that finds the related rows of one parent. */
interface Related {
  readonly kind: 'related';
  readonly rows: SelectAst;
  /** Where `rows` stands in the include's select, or `undefined` if the include aggregates its rows directly. */
  readonly rowsAlias: string | undefined;
  readonly value: ProjectionExpr;
  readonly key: ParentKey;
  readonly limited: boolean;
  readonly nested: ReadonlyMap<string, Include>;
}

interface Combined {
  readonly kind: 'combined';
  readonly value: ProjectionExpr;
  readonly branches: ReadonlyMap<
    string,
    { readonly column: string; readonly select: SelectAst; readonly include: Include | undefined }
  >;
}

type Include = Related | Combined;

export function joinIncludes(context: Context, ast: SelectAst): SelectAst {
  if (ast.locking !== undefined || ast.groupBy !== undefined || ast.distinct !== undefined)
    return ast;
  const includes = includesOf(context, ast);
  if (includes.size === 0 || ast.from === undefined) return ast;
  const statement = new Statement();
  const orderBy = ast.orderBy ?? [];
  const order = orderBy.map(({ expr }, i) => ProjectionItem.of(`__prisma_order_${i}`, expr));
  const page = new SelectAst({
    ...ast,
    from: ast.from,
    commonTableExpressions: undefined,
  });
  const pages = ast.limit !== undefined || ast.offset !== undefined || ast.distinctOn !== undefined;
  const { select, name } = statement.attach(
    pages ? page : page.withOrderBy([]),
    includes,
    order,
    [],
  );
  return new SelectAst({
    ...select,
    from: TableSource.named(name),
    commonTableExpressions: [...(ast.commonTableExpressions ?? []), ...statement.queries],
    orderBy: orderBy.map((item, i) => item.withExpr(ColumnRef.of(name, `__prisma_order_${i}`))),
  });
}

function includesOf(context: Context, parent: SelectAst): ReadonlyMap<string, Include> {
  return new Map(
    parent.projection.flatMap(({ alias, expr }) => {
      const include = expr.kind === 'subquery' ? describe(context, expr.query, parent) : undefined;
      return include === undefined ? [] : [[alias, include] as const];
    }),
  );
}

function describe(context: Context, query: SelectAst, parent: SelectAst): Include | undefined {
  const [item, ...others] = query.projection;
  if (item === undefined || others.length > 0 || !isPlain(query)) return undefined;
  if (query.from?.kind === 'derived-table-source' && query.where === undefined) {
    if ((query.joins ?? []).length > 0) return describeCombined(context, query, item.expr, parent);
    const { alias, query: rows } = query.from;
    return describeRelated(context, query, rows, alias, item.expr, parent);
  }
  return describeRelated(context, query, query, undefined, item.expr, parent);
}

function isPlain(query: SelectAst): boolean {
  return (
    query.commonTableExpressions === undefined &&
    query.locking === undefined &&
    query.groupBy === undefined &&
    query.having === undefined &&
    query.distinct === undefined &&
    query.distinctOn === undefined &&
    query.orderBy === undefined &&
    query.limit === undefined &&
    query.offset === undefined
  );
}

function describeCombined(
  context: Context,
  query: SelectAst,
  value: ProjectionExpr,
  parent: SelectAst,
): Include | undefined {
  const branches = new Map<
    string,
    { column: string; select: SelectAst; include: Include | undefined }
  >();
  for (const source of sourcesOf(query)) {
    const column = source.kind === 'derived-table-source' && source.query.projection[0]?.alias;
    if (source.kind !== 'derived-table-source' || !column) return undefined;
    branches.set(source.alias, {
      column,
      select: source.query,
      include: describe(context, source.query, parent),
    });
  }
  const changes = [...branches.values()].some(({ include }) => include !== undefined);
  return changes ? { kind: 'combined', value, branches } : undefined;
}

function describeRelated(
  context: Context,
  query: SelectAst,
  rows: SelectAst,
  rowsAlias: string | undefined,
  value: ProjectionExpr,
  parent: SelectAst,
): Include | undefined {
  const levels = levelsOf(rows);
  const core = levels.at(-1);
  if (core?.from?.kind !== 'table-source' || namesNoTable(query)) return undefined;
  if (levels.some((level) => !isRowsLevel(level))) return undefined;
  const parentAliases = aliasesOf(parent);
  const own = aliasesOf(core);
  const pairs = conjunctsOf(core.where).flatMap((condition) => {
    const pair = keyPair(condition, own, parentAliases);
    return pair === undefined ? [] : [pair];
  });
  const [first] = pairs;
  if (first === undefined || pairs.some((pair) => pair.own.table !== first.own.table))
    return undefined;
  const inside = allAliasesOf(query);
  const outside = query.collectColumnRefs().filter(({ table }) => !inside.has(table));
  if (outside.length !== pairs.length) return undefined;
  const table = sourcesOf(core).find((source) => aliasOf(source) === first.own.table);
  if (table?.kind !== 'table-source' || table.namespaceId === undefined) return undefined;
  const key = parentKey(
    context,
    parent,
    pairs.map((pair) => pair.outer),
  );
  if (key === undefined) return undefined;
  const nested = rowsAlias === undefined ? new Map<string, Include>() : includesOf(context, rows);
  const limited = levels.some(({ limit, offset }) => limit !== undefined || offset !== undefined);
  const indexed = hasIndexStartingWithAny(
    context,
    { namespaceId: table.namespaceId, tableName: table.name },
    pairs.map((pair) => pair.own.column),
  );
  if (nested.size === 0 && (indexed || limited)) return undefined;
  if (limited && !context.contract.requiredCapabilities.includes('db.lateral')) return undefined;
  return { kind: 'related', rows, rowsAlias, value, key, limited, nested };
}

const isRowsLevel = (level: SelectAst) =>
  level.commonTableExpressions === undefined &&
  level.locking === undefined &&
  level.groupBy === undefined &&
  level.having === undefined &&
  level.distinct === undefined;

/** The select itself, and those that it reads its rows from, down to the one that reads tables. */
function levelsOf(select: SelectAst): readonly SelectAst[] {
  const levels = [select];
  for (let { from, joins } = select; from?.kind === 'derived-table-source' && !joins; ) {
    levels.push(from.query);
    ({ from, joins } = from.query);
  }
  return levels;
}

/** The columns that the relation compares, if they are unique; otherwise a key of the row that can't be `NULL`, and those columns with it. */
function parentKey(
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
  const columns = compared.map(({ column }) => column);
  const distinct = compared.filter((ref, i) => columns.indexOf(ref.column) === i);
  const covered = resolveUniqueKeyColumnSets(contract, base.namespaceId, base.name).some((unique) =>
    unique.every((column) => columns.includes(column)),
  );
  if (covered) return { columns: distinct, identity: distinct.length };
  const identity = resolveRowIdentityColumns(contract, base.namespaceId, base.name);
  const has = (column: string) =>
    source.kind === 'table-source' ||
    source.query.projection.some(({ alias, expr }) => {
      return alias === column && expr.kind === 'column-ref' && expr.column === column;
    });
  if (identity.length === 0 || !identity.every(has)) return undefined;
  return {
    columns: [
      ...identity.map((column) => ColumnRef.of(first.table, column)),
      ...distinct.filter(({ column }) => !identity.includes(column)),
    ],
    identity: identity.length,
  };
}

function baseTable(source: TableSource | DerivedTableSource): TableSource | undefined {
  if (source.kind === 'table-source') return source;
  const { from } = source.query;
  return from === undefined || from.kind === 'function-source' ? undefined : baseTable(from);
}

class Statement {
  readonly queries: CommonTableExpression[] = [];
  #count = 0;

  /** Puts the rows of `parent` into a `WITH` query without their `includes`, and returns the select that joins the values of the includes to them. */
  attach(
    parent: SelectAst,
    includes: ReadonlyMap<string, Include>,
    hidden: readonly ProjectionItem[],
    keys: readonly ProjectionItem[],
  ): { readonly select: SelectAst; readonly name: string } {
    const name = `__prisma_rows_${this.#count++}`;
    const added: ProjectionItem[] = [...hidden];
    const joins: JoinAst[] = [];
    const later: Array<() => void> = [];
    const add = (expr: ProjectionExpr) => {
      const alias = `__prisma_column_${added.length}`;
      added.push(ProjectionItem.of(alias, expr));
      return ColumnRef.of(name, alias);
    };
    const readValue = (include: Include): AnyExpression => {
      if (include.kind === 'combined') {
        const values = new Map(
          [...include.branches].map(([alias, branch]) => [
            alias,
            branch.include === undefined
              ? add(SubqueryExpr.of(branch.select))
              : readValue(branch.include),
          ]),
        );
        return include.value.rewrite({
          columnRef: (ref) => values.get(ref.table) ?? ref,
        });
      }
      const columns = include.key.columns.map(add);
      const values = `__prisma_related_${this.#count++}`;
      later.push(() => this.relate(include, name, columns, values));
      joins.push(
        JoinAst.left(
          TableSource.named(values),
          AndExpr.of(
            columns
              .slice(0, include.key.identity)
              .map((column, i) => BinaryExpr.eq(ColumnRef.of(values, keyName(i)), column)),
          ),
        ),
      );
      return CaseExpr.of(
        [
          {
            condition: NullCheckExpr.isNull(ColumnRef.of(values, keyName(0))),
            value: emptyValue(include),
          },
        ],
        ColumnRef.of(values, VALUE),
      );
    };
    const projection = [...keys, ...parent.projection].map(({ alias, expr, codec }) => {
      const include = expr.kind === 'subquery' ? includes.get(alias) : undefined;
      return ProjectionItem.of(
        alias,
        include === undefined ? ColumnRef.of(name, alias) : readValue(include),
        codec,
      );
    });
    this.queries.push({
      name,
      query: parent.withProjection([
        ...parent.projection.filter(({ alias }) => !includes.has(alias)),
        ...added,
      ]),
    });
    for (const write of later) write();
    return {
      name,
      select: SelectAst.from(TableSource.named(name)).withProjection(projection).withJoins(joins),
    };
  }

  /** Writes the `WITH` query that has the value of an include for each distinct row of `parents`. */
  relate(
    { rows, rowsAlias, value, key, limited, nested }: Related,
    parents: string,
    columns: readonly ColumnRef[],
    name: string,
  ): void {
    const alias = `${name}_parents`;
    const source = this.#distinctRows(parents, columns, alias);
    const keyRefs = columns.map((_, i) => ColumnRef.of(alias, keyName(i)));
    const keys = keyRefs.map((ref, i) => ProjectionItem.of(keyName(i), ref));
    const outer = (ref: ColumnRef) => {
      const index = key.columns.findIndex(
        ({ table, column }) => table === ref.table && column === ref.column,
      );
      return keyRefs[index] ?? ref;
    };
    if (rowsAlias === undefined) {
      this.queries.push({
        name,
        query: ofAllParents(rows, source, keys, outer)
          .withProjection([...keys, ProjectionItem.of(VALUE, value)])
          .withGroupBy(keyRefs),
      });
      return;
    }
    const all = limited
      ? ofEachParent(rows, source, keys, outer)
      : ofAllParents(rows, source, keys, outer);
    const related = nested.size === 0 ? all : this.attachToRelated(all, nested, limited);
    const grouped = keys.map((_, i) => ColumnRef.of(rowsAlias, keyName(i)));
    this.queries.push({
      name,
      query: SelectAst.from(DerivedTableSource.as(rowsAlias, related))
        .withProjection([
          ...grouped.map((ref, i) => ProjectionItem.of(keyName(i), ref)),
          ProjectionItem.of(VALUE, value),
        ])
        .withGroupBy(grouped),
    });
  }

  attachToRelated(
    all: SelectAst,
    nested: ReadonlyMap<string, Include>,
    limited: boolean,
  ): SelectAst {
    if (!limited) return this.attach(all, nested, [], []).select;
    const [lateral] = all.joins ?? [];
    if (lateral?.source.kind !== 'derived-table-source') return all;
    const { alias, query } = lateral.source;
    // The key columns of the nested includes are read inside the lateral select, and so are the subqueries that stay.
    const inner = this.attach(query, nested, [], []);
    const written = this.queries.findIndex(({ name }) => name === inner.name);
    const page = this.queries[written];
    if (page === undefined) return all;
    const keys = all.projection.filter(({ alias: column }) => column.startsWith('__prisma_key_'));
    this.queries[written] = {
      name: page.name,
      query: SelectAst.from(all.from ?? lateral.source)
        .withJoins([JoinAst.inner(DerivedTableSource.as(alias, page.query), AndExpr.true(), true)])
        .withProjection([
          ...keys,
          ...page.query.projection.map((item) =>
            ProjectionItem.of(item.alias, ColumnRef.of(alias, item.alias), item.codec),
          ),
        ]),
    };
    return inner.select.withProjection([
      ...keys.map((key) => ProjectionItem.of(key.alias, ColumnRef.of(inner.name, key.alias))),
      ...inner.select.projection,
    ]);
  }

  #distinctRows(parents: string, columns: readonly ColumnRef[], alias: string): AnyFromSource {
    const names = columns.map((_, i) => keyName(i));
    const distinct = SelectAst.from(TableSource.named(parents))
      .withProjection(columns.map((ref, i) => ProjectionItem.of(keyName(i), ref)))
      .withDistinct();
    const array = (query: SelectAst) => FunctionCallExpr.of('array', [SubqueryExpr.of(query)]);
    if (columns.length === 1)
      return FunctionSource.of('unnest', [array(distinct)], { alias, columnAliases: names });
    const name = `${alias}_distinct`;
    this.queries.push({ name, query: distinct });
    return FunctionSource.of(
      'unnest',
      names.map((column) =>
        array(
          SelectAst.from(TableSource.named(name)).withProjection([
            ProjectionItem.of(column, ColumnRef.of(name, column)),
          ]),
        ),
      ),
      { alias, columnAliases: names },
    );
  }
}

/** The rows of all parents, with the key of the parent as further columns. */
function ofAllParents(
  select: SelectAst,
  parents: AnyFromSource,
  keys: readonly ProjectionItem[],
  outer: (ref: ColumnRef) => ColumnRef,
): SelectAst {
  if (select.from?.kind === 'derived-table-source') {
    const { alias, query } = select.from;
    return select
      .withFrom(DerivedTableSource.as(alias, ofAllParents(query, parents, keys, outer)))
      .withOrderBy([])
      .withProjection([
        ...keys.map((key) => ProjectionItem.of(key.alias, ColumnRef.of(alias, key.alias))),
        ...select.projection,
      ]);
  }
  const related: AnyExpression[] = [];
  const conditions: AnyExpression[] = [];
  for (const condition of conjunctsOf(select.where)) {
    const changed = condition.rewrite({ columnRef: outer });
    const relates =
      condition.kind === 'binary' &&
      condition.right.kind === 'column-ref' &&
      outer(condition.right) !== condition.right;
    (relates ? related : conditions).push(relates ? changed : condition);
  }
  const keyRefs = keys.flatMap(({ expr }) => (expr.kind === 'column-ref' ? [expr] : []));
  const projection = select.projection.map((item) =>
    item.expr.kind === 'window-func'
      ? ProjectionItem.of(
          item.alias,
          new WindowFuncExpr({
            fn: item.expr.fn,
            args: item.expr.args,
            partitionBy: [...keyRefs, ...(item.expr.partitionBy ?? [])],
            ...ifDefined('orderBy', item.expr.orderBy),
          }),
          item.codec,
        )
      : item,
  );
  const distinctOn = select.distinctOn === undefined ? [] : [...keyRefs, ...select.distinctOn];
  return select
    .withJoins([...(select.joins ?? []), JoinAst.inner(parents, AndExpr.of(related))])
    .withWhere(combineWhereExprs(conditions))
    .withProjection([...keys, ...projection])
    .withDistinctOn(distinctOn)
    .withOrderBy(
      distinctOn.length === 0
        ? []
        : [...keyRefs.map((ref) => OrderByItem.asc(ref)), ...(select.orderBy ?? [])],
    );
}

/** The rows of each parent, read by a select of its own that can stop at its limit. */
function ofEachParent(
  select: SelectAst,
  parents: AnyFromSource,
  keys: readonly ProjectionItem[],
  outer: (ref: ColumnRef) => ColumnRef,
): SelectAst {
  return SelectAst.from(parents)
    .withJoins([
      JoinAst.inner(
        DerivedTableSource.as('__prisma_limited', select.rewrite({ columnRef: outer })),
        AndExpr.true(),
        true,
      ),
    ])
    .withProjection(keys);
}

/** What the include gives a parent without related rows: its aggregate over no rows. */
function emptyValue({ rows, rowsAlias, value }: Related): AnyExpression {
  if (value.kind === 'json-array-agg') {
    const nothing = SelectAst.noFrom()
      .withProjection([ProjectionItem.of('nothing', LiteralExpr.of(null))])
      .withWhere(OrExpr.false());
    return SubqueryExpr.of(
      SelectAst.from(DerivedTableSource.as('__prisma_none', nothing)).withProjection([
        ProjectionItem.of(
          VALUE,
          JsonArrayAggExpr.of(
            new NativeJsonValueProjection(ColumnRef.of('__prisma_none', 'nothing')),
            'emptyArray',
          ),
        ),
      ]),
    );
  }
  const none = (select: SelectAst): SelectAst =>
    select.from?.kind === 'derived-table-source'
      ? select.withFrom(DerivedTableSource.as(select.from.alias, none(select.from.query)))
      : select.withWhere(OrExpr.false());
  const query =
    rowsAlias === undefined
      ? none(rows)
      : SelectAst.from(DerivedTableSource.as(rowsAlias, none(rows)));
  return SubqueryExpr.of(query.withProjection([ProjectionItem.of(VALUE, value)]));
}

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

/** Raw SQL and a column named without its table may read any row around them. */
function namesNoTable(select: SelectAst): boolean {
  let found = false;
  const seen = <Expr>(expr: Expr) => {
    found = true;
    return expr;
  };
  select.rewrite({ rawExpr: seen, identifierRef: seen });
  return found;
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

/** The aliases of a select and of every select in it. */
function allAliasesOf(select: SelectAst): ReadonlySet<string> {
  const aliases = new Set<string>();
  const add = (query: SelectAst) => {
    for (const alias of aliasesOf(query)) aliases.add(alias);
    return query;
  };
  select.rewrite({ select: add });
  return aliases;
}
