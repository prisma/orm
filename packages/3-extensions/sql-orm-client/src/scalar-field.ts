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

interface Field {
  readonly accessor: Expression<ScopeField>;
  readonly column: AnyExpression;
  readonly codec: CodecRef | undefined;
  readonly nullable: boolean;
  readonly context: ExecutionContext;
  readonly place: ComparisonPlace;
}

/** A method that the fields of one codec have. `of` makes it for a field and leaves the work to its call, because a query makes a field with every method and calls one. */
interface FieldMember {
  readonly name: string;
  readonly of: (field: Field) => (...args: never[]) => unknown;
}

const fieldMembers = new WeakMap<ExecutionContext, Map<string, readonly FieldMember[]>>();

function fieldMembersOf(context: ExecutionContext, codecId: string): readonly FieldMember[] {
  let byCodecId = fieldMembers.get(context);
  if (byCodecId === undefined) {
    byCodecId = new Map();
    fieldMembers.set(context, byCodecId);
  }
  let members = byCodecId.get(codecId);
  if (members === undefined) {
    members = [
      ...comparisonMembers(codecTraits(context, codecId)),
      ...extensionMembers(context, codecId),
    ];
    byCodecId.set(codecId, members);
  }
  return members;
}

function comparisonMembers(traits: readonly string[]): readonly FieldMember[] {
  return Object.entries(COMPARISON_METHODS_META)
    .filter(([, meta]) => meta.traits.every((trait) => traits.includes(trait)))
    .map(([name, meta]) => {
      const methodOf = ({ column, codec, place }: Field) =>
        operandChecked(name, meta.create(column, codec), place);
      const nullability = conditionNullability[name];
      return {
        name,
        of:
          nullability === undefined
            ? methodOf
            : (field) =>
                (...args: unknown[]) =>
                  conditionMethod(
                    methodOf(field),
                    nullability,
                    field.nullable,
                    field.context,
                    field.place,
                  )(...args),
      };
    });
}

function extensionMembers(context: ExecutionContext, codecId: string): readonly FieldMember[] {
  return [...(context.queryOperations.byCodecId.get(codecId) ?? [])].map(([name, entry]) => ({
    name,
    of: ({ accessor, place }) =>
      createExtensionMethodFactory(accessor, name, entry, context, place),
  }));
}

export function createScalarFieldAccessor(
  column: AnyExpression,
  codecId: string,
  nullable: boolean,
  codec: CodecRef | undefined,
  context: ExecutionContext,
  place: ComparisonPlace,
): ScalarField {
  const accessor = blindCast<
    Expression<ScopeField> & Record<string, unknown>,
    'scalar field accessor combines the expression protocol with generated comparison methods'
  >({
    returnType: { codecId, nullable, codec },
    buildAst: () => column,
  });
  const field: Field = { accessor, column, codec, nullable, context, place };
  for (const { name, of } of fieldMembersOf(context, codecId)) accessor[name] = of(field);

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
