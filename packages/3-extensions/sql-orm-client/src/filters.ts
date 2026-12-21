import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import {
  AndExpr,
  type AnyExpression,
  NullCheckExpr,
  OrExpr,
  type WhereArg,
} from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import { type Expression, isExpression } from '@internal/sql-relational-core/expression';
import { ExpressionImpl } from '@internal/sql-relational-core/family-wiring';
import { blindCast } from '@internal/utils/casts';
import { columnOfCallerField, getModelFieldColumns, modelOf } from './collection-contract';
import { hasTrait } from './column-codec';
import { ormError } from './orm-errors';
import { predicateComparison } from './predicate-comparison';
import { predicateExpression } from './predicate-expression';
import type { AliasedTable } from './table-scope';
import type { Condition, OptionalFiltersResult, ShorthandWhereFilter } from './types';
import { assertFilter, describeGiven, type FilterPlace, isFilterObject } from './undefined-values';
import { paramRefForStorageColumn } from './where-binding';

type AnyCondition = Condition<Contract<SqlStorage>>;

type TypedOperand = Expression<{ codecId: string; nullable: boolean; many?: never }>;

type TypedOperands = readonly [TypedOperand, ...TypedOperand[]];

type Combined<T extends TypedOperands> = Expression<{
  codecId: T[number]['returnType']['codecId'];
  nullable: true extends T[number]['returnType']['nullable'] ? true : false;
}>;

type TypedCodecId<T> = Extract<T, TypedOperand>['returnType']['codecId'];

type NodeOrCondition<T extends readonly AnyCondition[], Node> = T extends readonly []
  ? Node
  : true extends { [K in keyof T]: T[K] extends AnyExpression ? true : false }[number]
    ? Node
    : Node | Expression<{ codecId: TypedCodecId<T[number]>; nullable: boolean }>;

/** The filter expression of a condition: a condition from `fns` becomes its AST. */
export function conditionExpr(condition: AnyCondition): AnyExpression {
  return isFunctionCondition(condition) ? condition.buildAst() : condition;
}

/** A `where` callback's result as a filter: a condition from `fns` becomes its AST. */
export function whereArgOf(result: WhereArg | AnyCondition): WhereArg {
  return isFunctionCondition(result) ? result.buildAst() : result;
}

function isFunctionCondition(
  value: AnyCondition | WhereArg,
): value is Exclude<AnyCondition, AnyExpression> {
  return isExpression(value);
}

function allTyped(exprs: readonly AnyCondition[]): exprs is TypedOperands {
  return exprs.length > 0 && exprs.every(isExpression);
}

function combined(exprs: TypedOperands, ast: AnyExpression) {
  return new ExpressionImpl(ast, {
    codecId: exprs[0].returnType.codecId,
    nullable: exprs.some((expr) => expr.returnType.nullable),
  });
}

export function and<T extends TypedOperands>(...exprs: T): Combined<T>;
export function and<T extends readonly AnyCondition[]>(...exprs: T): NodeOrCondition<T, AndExpr>;
export function and(...exprs: AnyCondition[]): AndExpr | TypedOperand {
  const ast = AndExpr.of(exprs.map(conditionExpr));
  return allTyped(exprs) ? combined(exprs, ast) : ast;
}

export function or<T extends TypedOperands>(...exprs: T): Combined<T>;
export function or<T extends readonly AnyCondition[]>(...exprs: T): NodeOrCondition<T, OrExpr>;
export function or(...exprs: AnyCondition[]): OrExpr | TypedOperand {
  const ast = OrExpr.of(exprs.map(conditionExpr));
  return allTyped(exprs) ? combined(exprs, ast) : ast;
}

export function not<C extends string, N extends boolean>(
  expr: Expression<{ codecId: C; nullable: N; many?: never }>,
): Expression<{ codecId: C; nullable: N }>;
export function not<T extends AnyCondition>(
  expr: T & AnyCondition,
): NodeOrCondition<[T], AnyExpression>;
export function not(expr: AnyCondition): AnyExpression | TypedOperand {
  const ast = conditionExpr(expr).not();
  return isFunctionCondition(expr) ? combined([expr], ast) : ast;
}

/** Fixed through 8.x: two copies of the package at different versions recognise each other's `all()` by this key. */
const allMark = Symbol.for('@prisma/orm-client/all');

/** An empty `AND` that `where` reads as every row on purpose; to the renderers it is any other empty `AND`. */
class AllRowsExpr extends AndExpr {
  constructor() {
    super([]);
  }

  get [allMark](): true {
    return true;
  }
}

/** A condition every row meets. `where(all())` says that a write covers every row; an empty `and()` or `where({})` does not. */
export function all(): AnyExpression {
  return new AllRowsExpr();
}

/** Whether a filter is the result of `all()`, from this copy of the package or another. */
export function isAll(filter: unknown): boolean {
  return typeof filter === 'object' && filter !== null && allMark in filter;
}

interface OptionalFiltersTarget {
  readonly ctx: { readonly context: { readonly contract: Contract<SqlStorage> } };
  readonly namespaceId: string;
  readonly modelName: string;
  where(filters: object): unknown;
}

/** What `optionalFilters` returns: a function for `with` that filters the collection on each value that is set, or returns `undefined` when none is. */
export type OptionalFilters<Given extends object> = <C>(
  collection: C,
) => OptionalFiltersResult<C, Given>;

/**
 * Equality filters to apply only when their value is set, for `with`: `.with(optionalFilters({ status, published }))` adds `where({ status })` when `status` is not `undefined`, and the same for each other value. `null`, `0`, `false` and `''` are values to filter by. When every value is `undefined`, the collection is unchanged, so a bulk write still needs another filter. Keep a required filter in `where`, which refuses it when it is missing.
 */
export function optionalFilters<const Given extends object>(values: Given): OptionalFilters<Given> {
  if (!isFilterObject(values) || Array.isArray(values)) {
    throw ormError(
      'ORM.ARGUMENT_INVALID',
      `Cannot build optionalFilters: it was given ${describeGiven(values)}, not an object of filter values`,
      {
        why: 'optionalFilters filters on each field of one object, so anything else names no fields to filter on.',
        fix: 'Pass one object whose fields are the optional values, as in optionalFilters({ status, published }).',
        meta: { method: 'optionalFilters', problem: 'not-a-filter' },
      },
    );
  }
  const set = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
  return blindCast<
    OptionalFilters<Given>,
    'the type checks each field against the model of the collection with passes when it can; the function checks every field at run time'
  >((collection: OptionalFiltersTarget) => {
    const { ctx, namespaceId, modelName } = collection;
    const fieldColumns = getModelFieldColumns(ctx.context.contract, namespaceId, modelName);
    for (const fieldName of Object.keys(values)) {
      columnOfCallerField(ctx.context.contract, namespaceId, fieldColumns, modelName, fieldName);
    }
    return Object.keys(set).length === 0 ? undefined : collection.where(set);
  });
}

export function shorthandToWhereExpr<
  TContract extends Contract<SqlStorage>,
  NsId extends string,
  ModelName extends string,
>(
  context: ExecutionContext<TContract>,
  namespaceId: NsId,
  modelName: ModelName,
  filters: ShorthandWhereFilter<TContract, NsId, ModelName>,
  table: AliasedTable,
  method: FilterPlace['method'] = 'where',
): AnyExpression | undefined {
  assertFilter(filters, { model: modelName, method });
  const contract = context.contract;
  const fieldColumns = getModelFieldColumns(contract, namespaceId, modelName);

  const exprs: AnyExpression[] = [];
  for (const [fieldName, value] of Object.entries(filters)) {
    const columnName = columnOfCallerField(
      contract,
      namespaceId,
      fieldColumns,
      modelName,
      fieldName,
    );
    const left = table.column(columnName);

    if (value === null) {
      exprs.push(NullCheckExpr.isNull(left));
      continue;
    }

    assertFieldHasEqualityTrait(context, namespaceId, modelName, fieldName);
    exprs.push(
      predicateComparison(
        'eq',
        left,
        predicateExpression(value) ??
          paramRefForStorageColumn(contract, table.storage, columnName, value),
      ),
    );
  }

  if (exprs.length === 0) {
    return undefined;
  }

  return exprs.length === 1 ? exprs[0] : and(...exprs);
}

function assertFieldHasEqualityTrait(
  context: ExecutionContext,
  namespaceId: string,
  modelName: string,
  fieldName: string,
): void {
  const fieldType = modelOf(context.contract, namespaceId, modelName)?.fields?.[fieldName]?.type;
  const codecId = fieldType?.kind === 'scalar' ? fieldType.codecId : undefined;
  if (codecId === undefined || !hasTrait(context, codecId, 'equality')) {
    throw ormError(
      'ORM.FILTER_UNSUPPORTED',
      `Shorthand filter on "${modelName}.${fieldName}": field does not support equality comparisons`,
      { meta: { model: modelName, field: fieldName, trait: 'equality' } },
    );
  }
}
