import type {
  AnyExpression,
  AnyFromSource,
  ColumnRef,
  SelectAst,
} from '@internal/sql-relational-core/ast';

/** What a select reads from and joins. */
export function sourcesOf({ from, joins = [] }: SelectAst): readonly AnyFromSource[] {
  return [...(from === undefined ? [] : [from]), ...joins.map(({ source }) => source)];
}

export function aliasOf(source: AnyFromSource): string | undefined {
  return source.kind === 'table-source' ? (source.alias ?? source.name) : source.alias;
}

export function aliasesOf(select: SelectAst): ReadonlySet<string> {
  return new Set(sourcesOf(select).flatMap((source) => aliasOf(source) ?? []));
}

export interface KeyPair {
  readonly own: ColumnRef;
  readonly outer: ColumnRef;
}

/** The columns of a condition that relates rows, which the ORM writes with the related column on the left. The order matters to SQLite, which compares by the collation of the left one. */
export function keyPair(
  condition: AnyExpression,
  own: ReadonlySet<string>,
  outer: ReadonlySet<string>,
): KeyPair | undefined {
  if (condition.kind !== 'binary' || condition.op !== 'eq') return undefined;
  const { left, right } = condition;
  if (left.kind !== 'column-ref' || right.kind !== 'column-ref') return undefined;
  return own.has(left.table) && outer.has(right.table) ? { own: left, outer: right } : undefined;
}

/** Whether a select holds raw SQL or a column named without its table, which may mean a column of any row around it. */
export function namesColumnsWithoutTable(select: SelectAst): boolean {
  let found = false;
  const find = <Expr>(expr: Expr) => {
    found = true;
    return expr;
  };
  select.rewrite({ rawExpr: find, identifierRef: find });
  return found;
}
