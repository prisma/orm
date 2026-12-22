import type { Contract } from '@internal/contract/types';
import type { CodecRef } from '@internal/framework-components/codec';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { SqlOperationEntry } from '@internal/sql-operations';
import type { AnyExpression } from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import {
  type Expression,
  isExpression,
  type ScopeField,
} from '@internal/sql-relational-core/expression';
import { booleanCodecIdOf } from '@internal/sql-relational-core/functions';
import { blindCast } from '@internal/utils/casts';
import { codecTraits } from './column-codec';
import { COMPARISON_METHODS_META, type ComparisonMethodFns } from './types';
import { assertBoundOperands, type ComparisonPlace, operandChecked } from './undefined-values';

export type ScalarField = Expression<ScopeField> & FieldConditionMethods;

type FieldConditionMethods = Partial<
  ComparisonMethodFns<unknown, never, never, Contract<SqlStorage>, boolean>
>;

function isNullableOperand(operand: unknown): boolean {
  return operand === null || (isExpression(operand) && operand.returnType.nullable);
}

type ConditionNullability = (fieldNullable: boolean, operand: unknown) => boolean;

const comparisonNullable: ConditionNullability = (fieldNullable, operand) =>
  fieldNullable || isNullableOperand(operand);

const equalityNullable: ConditionNullability = (fieldNullable, operand) =>
  operand !== null && comparisonNullable(fieldNullable, operand);

const membershipNullable: ConditionNullability = (fieldNullable) => fieldNullable;

const conditionNullability: Readonly<Record<string, ConditionNullability>> = {
  eq: equalityNullable,
  neq: equalityNullable,
  gt: comparisonNullable,
  lt: comparisonNullable,
  gte: comparisonNullable,
  lte: comparisonNullable,
  like: comparisonNullable,
  in: membershipNullable,
  notIn: membershipNullable,
  isNull: () => false,
  isNotNull: () => false,
};

function conditionMethod(
  method: (...args: never[]) => unknown,
  nullability: ConditionNullability,
  fieldNullable: boolean,
  context: ExecutionContext,
  place: ComparisonPlace,
) {
  const build = blindCast<
    (...args: unknown[]) => AnyExpression,
    'each comparison factory takes the operands its method type names and returns a predicate node'
  >(method);
  return (...args: unknown[]) => {
    const codecId = booleanCodecIdOf(context);
    return createScalarFieldAccessor(
      build(...args),
      codecId,
      nullability(fieldNullable, args[0]),
      { codecId },
      context,
      place,
    );
  };
}

export function fieldOf(
  expression: Expression<ScopeField>,
  context: ExecutionContext,
  place: ComparisonPlace,
): ScalarField {
  const { codecId, nullable } = expression.returnType;
  return createScalarFieldAccessor(
    expression.buildAst(),
    codecId,
    nullable,
    { codecId },
    context,
    place,
  );
}

export function createScalarFieldAccessor(
  column: AnyExpression,
  codecId: string,
  nullable: boolean,
  codec: CodecRef | undefined,
  context: ExecutionContext,
  place: ComparisonPlace,
): ScalarField {
  const traits = codecTraits(context, codecId);
  const comparisonEntries: Array<[string, unknown]> = [];
  for (const [name, meta] of Object.entries(COMPARISON_METHODS_META)) {
    if (meta.traits.some((t) => !traits.includes(t))) continue;
    const method = operandChecked(name, meta.create(column, codec), place);
    const nullability = conditionNullability[name];
    comparisonEntries.push([
      name,
      nullability === undefined
        ? method
        : conditionMethod(method, nullability, nullable, context, place),
    ]);
  }

  const accessor = blindCast<
    Expression<ScopeField> & Record<string, unknown>,
    'scalar field accessor combines the expression protocol with generated comparison methods'
  >({
    returnType: { codecId, nullable, codec },
    buildAst: () => column,
    ...Object.fromEntries(comparisonEntries),
  });

  for (const [name, entry] of context.queryOperations.byCodecId.get(codecId) ?? []) {
    accessor[name] = createExtensionMethodFactory(accessor, name, entry, context, place);
  }

  return blindCast<
    ScalarField,
    'scalar field accessor exposes comparison methods dynamically by codec traits'
  >(accessor);
}

function createExtensionMethodFactory(
  selfExpr: Expression<ScopeField>,
  name: string,
  entry: SqlOperationEntry,
  context: ExecutionContext,
  place: ComparisonPlace,
): (...args: unknown[]) => unknown {
  return (...args: unknown[]) => {
    // `entry.impl` is typed `(...args: never[]) => QueryOperationReturn` —
    // `never[]` args block direct invocation with unknown values, and the
    // declared return omits `buildAst` (sql-contract intentionally doesn't
    // depend on relational-core). Cast here to the practical shape: authors
    // always return Expression<ScopeField> via `buildOperation`.
    const impl = blindCast<
      (self: unknown, ...args: unknown[]) => Expression<ScopeField>,
      'registered SQL operation implementations return relational-core expressions at runtime'
    >(entry.impl);
    const result = impl(selfExpr, ...args);
    const resultAst = result.buildAst();
    assertBoundOperands(resultAst, name, place);
    const { codecId } = result.returnType;
    const nullable = selfExpr.returnType.nullable || result.returnType.nullable;

    return createScalarFieldAccessor(resultAst, codecId, nullable, { codecId }, context, place);
  };
}
