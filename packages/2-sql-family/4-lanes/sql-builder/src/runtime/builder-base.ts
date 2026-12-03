import type { PlanMeta } from '@internal/contract/types';
import type { CodecRef } from '@internal/framework-components/codec';
import type {
  AnnotationValue,
  AppliedMutationDefault,
  MutationDefaultsOptions,
  OperationKind,
} from '@internal/framework-components/runtime';
import { capabilityUnavailableMessage } from '@internal/sql-contract/capability-messages';
import type { SqlStorage, StorageTable } from '@internal/sql-contract/types';
import type { SqlOperationEntry } from '@internal/sql-operations';
import {
  AndExpr,
  type AnyExpression as AstExpression,
  collectOrderedParamRefs,
  IdentifierRef,
  isAggregateProjection,
  isOrderByDirection,
  isOrderByNulls,
  type LimitOffsetValue,
  type LockConflict,
  type LockingClause,
  lockIncompatible,
  OrderByItem,
  ProjectionItem,
  refuseReservedResultColumn,
  SelectAst,
  type TableSource,
} from '@internal/sql-relational-core/ast';
import { codecRefForStorageColumn } from '@internal/sql-relational-core/codec-descriptor-registry';
import type { ListScopeField, RawCodecInferer } from '@internal/sql-relational-core/expression';
import { createFunctions } from '@internal/sql-relational-core/functions';
import type { SqlQueryPlan } from '@internal/sql-relational-core/plan';
import type { SqlAggregateDescriptorRegistry } from '@internal/sql-relational-core/query-lane-context';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { type StructuredError, structuredError } from '@internal/utils/structured-error';
import type {
  AggregateFunctions,
  Expression,
  FieldProxy,
  OrderByOptions,
  OrderByScope,
} from '../expression';
import type {
  GatedMethod,
  MergeScopes,
  NullableScope,
  QueryContext,
  Scope,
  ScopeField,
  ScopeTable,
} from '../scope';
import { assertColumnsInScope } from './column-scope';
import { projectionAstOf } from './expression-impl';
import { createFieldProxy } from './field-proxy';
import { createAggregateFunctions } from './functions';

export type ExprCallback = (fields: FieldProxy<Scope>, fns: unknown) => Expression<ScopeField>;

export class BuilderBase<Capabilities = unknown> {
  protected readonly ctx: BuilderContext;

  constructor(ctx: BuilderContext) {
    this.ctx = ctx;
  }

  protected _gate<Req extends string, Args extends unknown[], R>(
    required: Req,
    methodName: string,
    method: (...args: Args) => R,
  ): GatedMethod<Capabilities, Req, (...args: Args) => R> {
    return ((...args: Args): R => {
      assertCapability(this.ctx, required, methodName);
      return method(...args);
    }) as GatedMethod<Capabilities, Req, (...args: Args) => R>;
  }
}

export interface BuilderState {
  readonly from: TableSource;
  readonly joins: readonly import('@internal/sql-relational-core/ast').JoinAst[];
  readonly projections: readonly ProjectionItem[];
  readonly where: readonly AstExpression[];
  readonly orderBy: readonly OrderByItem[];
  readonly groupBy: readonly AstExpression[];
  readonly having: AstExpression | undefined;
  readonly limit: LimitOffsetValue | undefined;
  readonly offset: LimitOffsetValue | undefined;
  readonly distinct: true | undefined;
  readonly distinctOn: readonly AstExpression[] | undefined;
  readonly locking: readonly LockingClause[] | undefined;
  readonly scope: Scope;
  readonly rowFields: Record<string, ScopeField>;
  /**
   * Annotations accumulated through `.annotate(...)` calls. Stored as
   * a `Map<namespace, AnnotationValue>` so duplicate namespaces
   * last-write-win. Empty on a fresh state.
   */
  readonly annotations: ReadonlyMap<string, AnnotationValue<unknown, OperationKind>>;
}

export interface BuilderContext {
  readonly capabilities: readonly string[];
  readonly queryOperationTypes: Readonly<Record<string, SqlOperationEntry>>;
  readonly target: string;
  readonly storageHash: string;
  /**
   * Contract storage carried by the builder context so column-bound `ParamRef` / `ProjectionItem` construction sites can derive a {@link CodecRef} for each `(table, column)` via {@link codecRefFor}. Builder paths that mint AST nodes without storage (rare — tests, ad-hoc lower paths) leave it undefined; the codec slot then stays `undefined` on the resulting nodes.
   */
  readonly storage: SqlStorage | undefined;
  readonly applyMutationDefaults: (
    options: MutationDefaultsOptions,
  ) => ReadonlyArray<AppliedMutationDefault>;
  /**
   * Codec inferer used inside `createBuiltinFunctions` to construct the raw-SQL tag — `fns.raw` dispatches through `inferCodec(value)` for bare-literal interpolations.
   */
  readonly rawCodecInferer: RawCodecInferer;
  /**
   * Aggregate result identity, resolved from the descriptors the composed stack contributes. The lane asks it what an aggregate's result carries rather than assuming the input's codec or naming a target's codec id.
   */
  readonly aggregates: SqlAggregateDescriptorRegistry;
  /**
   * Whether the composed stack can build the codec from its id alone: a descriptor is registered and needs no type parameters. A computed result names its codec id but no codec ref; the lane stamps a ref from that id only when the runtime can resolve it.
   */
  readonly materializesWithoutTypeParams: (codecId: string) => boolean;
  readonly booleanCodecId: string;
}

/**
 * Derive the canonical {@link CodecRef} for a `(table, column)` from the builder context's storage. Returns `undefined` when the builder context has no storage attached or when the column is unknown to the contract.
 */
export function codecRefFor(
  ctx: BuilderContext,
  namespaceId: string,
  tableName: string,
  columnName: string,
): CodecRef | undefined {
  if (!ctx.storage) return undefined;
  return codecRefForStorageColumn(ctx.storage, namespaceId, tableName, columnName);
}

export function emptyState(from: TableSource, scope: Scope): BuilderState {
  return {
    from,
    joins: [],
    projections: [],
    where: [],
    orderBy: [],
    groupBy: [],
    having: undefined,
    limit: undefined,
    offset: undefined,
    distinct: undefined,
    distinctOn: undefined,
    locking: undefined,
    scope,
    rowFields: {},
    annotations: new Map(),
  };
}

export function cloneState(state: BuilderState, overrides: Partial<BuilderState>): BuilderState {
  return { ...state, ...overrides };
}

export function combineWhereExprs(exprs: readonly AstExpression[]): AstExpression | undefined {
  if (exprs.length === 0) return undefined;
  if (exprs.length === 1) return exprs[0];
  return AndExpr.of(exprs);
}

const lockConflictKinds = [
  'distinct',
  'distinctOn',
  'groupBy',
  'having',
] as const satisfies readonly LockConflict[];

function lockConflictOf(state: BuilderState): LockConflict | undefined {
  const conflicts: Record<(typeof lockConflictKinds)[number], boolean> = {
    distinct: state.distinct !== undefined,
    distinctOn: state.distinctOn !== undefined && state.distinctOn.length > 0,
    groupBy: state.groupBy.length > 0,
    having: state.having !== undefined,
  };
  return lockConflictKinds.find((conflict) => conflicts[conflict]);
}

function assertLockable(state: BuilderState): void {
  if (state.locking === undefined) return;
  const conflict = lockConflictOf(state);
  if (conflict !== undefined) {
    throw lockIncompatible(conflict, `A locking clause cannot be combined with ${conflict}`);
  }
  const item = state.projections.find(isAggregateProjection);
  if (item !== undefined) {
    throw lockIncompatible(
      'aggregate',
      `A locking clause cannot be combined with an aggregate or window function in the projection (column "${item.alias}")`,
    );
  }
}

export function assertNotLocked(state: BuilderState): void {
  if (state.locking !== undefined) {
    throw lockIncompatible('subquery', 'A locked select cannot be used as a subquery');
  }
}

export function buildSelectAst(state: BuilderState): SelectAst {
  assertLockable(state);
  const where = combineWhereExprs(state.where);
  return new SelectAst({
    from: state.from,
    joins: state.joins.length > 0 ? state.joins : undefined,
    projection: state.projections,
    where,
    orderBy: state.orderBy.length > 0 ? state.orderBy : undefined,
    distinct: state.distinct,
    distinctOn: state.distinctOn && state.distinctOn.length > 0 ? state.distinctOn : undefined,
    groupBy: state.groupBy.length > 0 ? state.groupBy : undefined,
    having: state.having,
    limit: state.limit,
    offset: state.offset,
    locking: state.locking,
    selectAllIntent: undefined,
  });
}

export function buildQueryPlan<Row = unknown>(
  ast: import('@internal/sql-relational-core/ast').AnyQueryAst,
  ctx: BuilderContext,
  annotations?: ReadonlyMap<string, AnnotationValue<unknown, OperationKind>>,
): SqlQueryPlan<Row> {
  assertColumnsInScope(ast);
  const paramValues = collectOrderedParamRefs(ast).map((r) =>
    r.kind === 'param-ref' ? r.value : undefined,
  );

  // SQL DSL has no framework-reserved namespace keys (e.g. `codecs`) in
  // scope at `.build()` time, so user annotations land verbatim here. The
  // ORM dispatch path — which compiles to plans that may already carry
  // reserved keys — enforces the precedence rule in `mergeAnnotations`
  // (`sql-orm-client/src/query-plan-meta.ts`).
  const annotationsRecord =
    annotations !== undefined && annotations.size > 0
      ? Object.freeze(Object.fromEntries(annotations))
      : undefined;
  const meta: PlanMeta = Object.freeze({
    target: ctx.target,
    storageHash: ctx.storageHash,
    lane: 'dsl',
    ...ifDefined('annotations', annotationsRecord),
  });

  return Object.freeze({ ast, params: paramValues, meta });
}

export function buildPlan<Row = unknown>(
  state: BuilderState,
  ctx: BuilderContext,
): SqlQueryPlan<Row> {
  return buildQueryPlan<Row>(buildSelectAst(state), ctx, state.annotations);
}

export function tableToScope(
  alias: string,
  table: StorageTable,
  options?: {
    readonly storage?: SqlStorage | undefined;
    readonly namespaceId?: string | undefined;
    readonly tableName?: string | undefined;
  },
): Scope {
  const storage = options?.storage;
  const lookupName = options?.tableName;
  const namespaceId = options?.namespaceId;
  const fields: ScopeTable = {};
  for (const [colName, col] of Object.entries(table.columns)) {
    const codec =
      storage && lookupName && namespaceId !== undefined
        ? codecRefForStorageColumn(storage, namespaceId, lookupName, colName)
        : undefined;
    const list: Pick<ListScopeField, 'many' | 'elementNullable'> | undefined = col.many
      ? { many: true, elementNullable: col.many.elementNullable }
      : undefined;
    fields[colName] = {
      codecId: col.codecId,
      nullable: col.nullable,
      ...list,
      ...ifDefined('codec', codec),
    };
  }
  return { topLevel: { ...fields }, namespaces: { [alias]: fields } };
}

/** The field `table` owns under `name`; an inherited property such as `constructor` is no field. */
export function ownScopeField(table: ScopeTable, name: string): ScopeField | undefined {
  return Object.hasOwn(table, name) ? table[name] : undefined;
}

export function mergeScopes<A extends Scope, B extends Scope>(a: A, b: B): MergeScopes<A, B> {
  const topLevel: ScopeTable = {};
  const aNames = scopeColumnNames(a);
  const bNames = scopeColumnNames(b);
  for (const [k, v] of Object.entries(a.topLevel)) {
    if (!bNames.has(k)) topLevel[k] = v;
  }
  for (const [k, v] of Object.entries(b.topLevel)) {
    if (!aNames.has(k)) topLevel[k] = v;
  }
  return blindCast<MergeScopes<A, B>, 'the loops above compute the topLevel MergeScopes describes'>(
    {
      topLevel,
      namespaces: { ...a.namespaces, ...b.namespaces },
    },
  );
}

function columnScopeError(
  scope: Scope,
  column: string,
  method: string | undefined,
): StructuredError {
  const tables = Object.entries(scope.namespaces)
    .filter(([, fields]) => Object.hasOwn(fields, column))
    .map(([table]) => table);
  if (tables.length < 2) {
    const where = method === undefined ? '' : ` for ${method}`;
    return structuredError('ORM.COLUMN_UNKNOWN', `Column "${column}" not found in scope${where}`, {
      meta: { column },
    });
  }
  const where = method === undefined ? '' : ` in ${method}`;
  const tablePlaceholder = tables.every(isIdentifier) ? '.<table>' : "['<table>']";
  const tableRead = `(f) => f${tablePlaceholder}${propertyAccess(column)}`;
  const suggestion =
    method === undefined
      ? `select(${stringLiteral(column)}, ${tableRead})`
      : `${method}(${tableRead})`;
  const restOfCall =
    method === 'orderBy'
      ? 'keep its options'
      : `name any other columns in a separate ${method ?? 'select'} call`;
  return structuredError(
    'ORM.COLUMN_AMBIGUOUS',
    `Column "${column}"${where} is in more than one joined table (${tables.join(', ')})`,
    {
      fix: `Name the table the column comes from (${listOfAlternatives(tables)}); ${restOfCall}: ${suggestion}`,
      meta: { column, candidates: tables },
    },
  );
}

function isIdentifier(name: string): boolean {
  return /^[A-Za-z_$][\w$]*$/.test(name);
}

function stringLiteral(value: string): string {
  return `'${value.replace(/['\\]/g, '\\$&')}'`;
}

function propertyAccess(name: string): string {
  return isIdentifier(name) ? `.${name}` : `[${stringLiteral(name)}]`;
}

function listOfAlternatives(names: readonly string[]): string {
  return `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;
}

function scopeColumnNames(scope: Scope): ReadonlySet<string> {
  return new Set([
    ...Object.keys(scope.topLevel),
    ...Object.values(scope.namespaces).flatMap((fields) => Object.keys(fields)),
  ]);
}

export function nullableScope<S extends Scope>(scope: S): NullableScope<S> {
  const nullableFields = new Map<ScopeField, ScopeField>();
  const toNullable = (field: ScopeField): ScopeField => {
    const existing = nullableFields.get(field);
    if (existing) return existing;
    const nullable: ScopeField = { ...field, nullable: true };
    nullableFields.set(field, nullable);
    return nullable;
  };
  const mkNullable = (tbl: ScopeTable): ScopeTable => {
    const result: ScopeTable = {};
    for (const [k, v] of Object.entries(tbl)) {
      result[k] = toNullable(v);
    }
    return result;
  };
  const namespaces: Record<string, ScopeTable> = {};
  for (const [k, v] of Object.entries(scope.namespaces)) {
    namespaces[k] = mkNullable(v);
  }
  return { topLevel: mkNullable(scope.topLevel), namespaces } as NullableScope<S>;
}

export function orderByScopeOf<S extends Scope, R extends Record<string, ScopeField>>(
  scope: S,
  rowFields: R,
): OrderByScope<S, R> {
  const aliasFields = { ...rowFields };
  for (const alias in aliasFields) {
    aliasFields[alias] = { ...rowFields[alias] };
  }
  return {
    topLevel: { ...scope.topLevel, ...aliasFields },
    namespaces: scope.namespaces,
  };
}

export function assertCapability(ctx: BuilderContext, required: string, methodName: string): void {
  if (ctx.capabilities.includes(required)) return;
  throw structuredError(
    'ORM.CAPABILITY_MISSING',
    capabilityUnavailableMessage(`\`${methodName}()\``, [required]),
    { meta: { method: methodName, capability: required } },
  );
}

export function codecRefOf(field: ScopeField, ctx: BuilderContext): CodecRef | undefined {
  if (field.codec !== undefined) return field.codec;
  return ctx.materializesWithoutTypeParams(field.codecId) ? { codecId: field.codecId } : undefined;
}

export function resolveSelectArgs(
  args: unknown[],
  scope: Scope,
  ctx: BuilderContext,
): { projections: ProjectionItem[]; newRowFields: Record<string, ScopeField> } {
  const projections: ProjectionItem[] = [];
  const newRowFields: Record<string, ScopeField> = {};

  if (args.length === 0) return { projections, newRowFields };

  if (typeof args[0] === 'string' && (args.length === 1 || typeof args[1] !== 'function')) {
    for (const colName of args as string[]) {
      const field = ownScopeField(scope.topLevel, colName);
      if (!field) throw columnScopeError(scope, colName, undefined);
      projections.push(
        ProjectionItem.of(colName, IdentifierRef.of(colName), codecRefOf(field, ctx)),
      );
      newRowFields[colName] = field;
    }
    return { projections, newRowFields };
  }

  if (typeof args[0] === 'string' && typeof args[1] === 'function') {
    const alias = args[0] as string;
    const exprFn = args[1] as (
      f: FieldProxy<Scope>,
      fns: AggregateFunctions<QueryContext>,
    ) => Expression<ScopeField>;
    const fns = createAggregateFunctions(
      ctx.queryOperationTypes,
      ctx.rawCodecInferer,
      ctx.aggregates,
      ctx.booleanCodecId,
    );
    refuseReservedResultColumn(alias, 'select');
    const result = exprFn(createFieldProxy(scope), fns);
    const field = result.returnType;
    projections.push(ProjectionItem.of(alias, projectionAstOf(result), codecRefOf(field, ctx)));
    newRowFields[alias] = field;
    return { projections, newRowFields };
  }

  if (typeof args[0] === 'function') {
    const callbackFn = args[0] as (
      f: FieldProxy<Scope>,
      fns: AggregateFunctions<QueryContext>,
    ) => Record<string, Expression<ScopeField>>;
    const fns = createAggregateFunctions(
      ctx.queryOperationTypes,
      ctx.rawCodecInferer,
      ctx.aggregates,
      ctx.booleanCodecId,
    );
    const record = callbackFn(createFieldProxy(scope), fns);
    for (const [key, expr] of Object.entries(record)) {
      refuseReservedResultColumn(key, 'select');
      const field = expr.returnType;
      projections.push(ProjectionItem.of(key, projectionAstOf(expr), codecRefOf(field, ctx)));
      newRowFields[key] = field;
    }
    return { projections, newRowFields };
  }

  throw structuredError('ORM.ARGUMENT_INVALID', 'Invalid .select() arguments');
}

export function resolveOrderBy(
  arg: unknown,
  options: OrderByOptions | undefined,
  scope: Scope,
  rowFields: Record<string, ScopeField>,
  ctx: BuilderContext,
  useAggregateFns: boolean,
): OrderByItem {
  const direction = options?.direction ?? 'asc';
  const nulls = options?.nulls;
  if (!isOrderByDirection(direction)) {
    throw structuredError('ORM.ARGUMENT_INVALID', 'orderBy direction must be "asc" or "desc"', {
      meta: { direction: String(direction) },
    });
  }
  if (nulls !== undefined && !isOrderByNulls(nulls)) {
    throw structuredError('ORM.ARGUMENT_INVALID', 'orderBy nulls must be "first" or "last"', {
      meta: { nulls: String(nulls) },
    });
  }
  const toOrderByItem = (expr: AstExpression): OrderByItem =>
    new OrderByItem(expr, direction, nulls);

  if (typeof arg === 'string') {
    const combined = orderByScopeOf(scope, rowFields);
    if (!Object.hasOwn(combined.topLevel, arg)) throw columnScopeError(scope, arg, 'orderBy');
    return toOrderByItem(IdentifierRef.of(arg));
  }

  if (typeof arg === 'function') {
    const combined = orderByScopeOf(scope, rowFields);
    const fns = useAggregateFns
      ? createAggregateFunctions(
          ctx.queryOperationTypes,
          ctx.rawCodecInferer,
          ctx.aggregates,
          ctx.booleanCodecId,
        )
      : createFunctions(ctx.queryOperationTypes, ctx.rawCodecInferer, ctx.booleanCodecId);
    const result = (arg as ExprCallback)(createFieldProxy(combined), fns);
    return toOrderByItem(result.buildAst());
  }

  throw structuredError('ORM.ARGUMENT_INVALID', 'Invalid orderBy argument');
}

export function resolveGroupBy(
  args: unknown[],
  scope: Scope,
  rowFields: Record<string, ScopeField>,
  ctx: BuilderContext,
): AstExpression[] {
  if (typeof args[0] === 'string') {
    const combined = orderByScopeOf(scope, rowFields);
    return (args as string[]).map((colName) => {
      if (!Object.hasOwn(combined.topLevel, colName))
        throw columnScopeError(scope, colName, 'groupBy');
      return IdentifierRef.of(colName);
    });
  }

  if (typeof args[0] === 'function') {
    const combined = orderByScopeOf(scope, rowFields);
    const fns = createFunctions(ctx.queryOperationTypes, ctx.rawCodecInferer, ctx.booleanCodecId);
    const result = (args[0] as ExprCallback)(createFieldProxy(combined), fns);
    return [result.buildAst()];
  }

  throw structuredError('ORM.ARGUMENT_INVALID', 'Invalid groupBy arguments');
}

export function resolveDistinctOn(
  args: unknown[],
  scope: Scope,
  rowFields: Record<string, ScopeField>,
  ctx: BuilderContext,
): AstExpression[] {
  if (args.length === 1 && typeof args[0] === 'function') {
    const combined = orderByScopeOf(scope, rowFields);
    const fns = createFunctions(ctx.queryOperationTypes, ctx.rawCodecInferer, ctx.booleanCodecId);
    const result = (args[0] as ExprCallback)(createFieldProxy(combined), fns);
    return [result.buildAst()];
  }
  const combined = orderByScopeOf(scope, rowFields);
  return (args as string[]).map((colName) => {
    if (!Object.hasOwn(combined.topLevel, colName))
      throw columnScopeError(scope, colName, 'distinctOn');
    return IdentifierRef.of(colName);
  });
}
