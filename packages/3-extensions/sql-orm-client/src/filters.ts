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
import { columnOfCallerField, getModelFieldColumns, modelOf } from './collection-contract';
import { hasTrait } from './column-codec';
import { ormError } from './orm-errors';
import { predicateComparison } from './predicate-comparison';
import { predicateExpression } from './predicate-expression';
import type { AliasedTable } from './table-scope';
import type { Condition, ShorthandWhereFilter } from './types';
import { assertConditionPart, assertFilter, type FilterPlace } from './undefined-values';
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
  for (const expr of exprs) assertConditionPart(expr, 'and');
  const ast = AndExpr.of(exprs.map(conditionExpr));
  return allTyped(exprs) ? combined(exprs, ast) : ast;
}

export function or<T extends TypedOperands>(...exprs: T): Combined<T>;
export function or<T extends readonly AnyCondition[]>(...exprs: T): NodeOrCondition<T, OrExpr>;
export function or(...exprs: AnyCondition[]): OrExpr | TypedOperand {
  for (const expr of exprs) assertConditionPart(expr, 'or');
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
  assertConditionPart(expr, 'not');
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
