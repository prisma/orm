import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import type { AnyExpression } from './ast/types';
import type { CodecIdsWithTrait } from './codec-ids-with-trait';
import {
  type CodecTypesBase,
  type CodecValue,
  codecOf,
  type Expression,
  isExpression,
  type ScopeField,
  toExpr,
} from './expression';

type NumericCodecId<CT extends CodecTypesBase> = CodecIdsWithTrait<CT, ['numeric']>;

export type SameCodecIds<CodecId extends string> = { readonly [K in CodecId]: K };

/**
 * The two generic signatures of a numeric operation. `Result` is intersected with each result, so a lane can add its own members to the expression, as the ORM adds `asc()` and `desc()`.
 */
export type NumericOperationImpl<
  CT extends CodecTypesBase,
  ResultCodecIds extends Readonly<Record<string, string>>,
  Result = unknown,
> = {
  <CodecId extends keyof ResultCodecIds & string, Nullable extends boolean>(
    self: Expression<{ codecId: CodecId; nullable: Nullable; many?: never }>,
    other: NoInfer<
      | Expression<{ codecId: CodecId; nullable: false; many?: never }>
      | CodecValue<CodecId, false, CT>
    >,
  ): Expression<{ codecId: ResultCodecIds[CodecId]; nullable: Nullable }> & Result;
  <CodecId extends keyof ResultCodecIds & string, Nullable extends boolean>(
    self: Expression<{ codecId: CodecId; nullable: Nullable; many?: never }>,
    other: NoInfer<Expression<{ codecId: CodecId; nullable: boolean; many?: never }>>,
  ): Expression<{ codecId: ResultCodecIds[CodecId]; nullable: true }> & Result;
};

export type NumericOperationEntry<
  CT extends CodecTypesBase,
  ResultCodecIds extends Readonly<Record<string, string>> = SameCodecIds<NumericCodecId<CT>>,
> = {
  readonly impl: NumericOperationImpl<CT, ResultCodecIds>;
  /**
   * Type only: the result codec of each operand codec. A lane that wraps `impl`'s result rebuilds its signatures from this, as TypeScript reads a generic signature's type parameters at their constraints.
   */
  readonly resultCodecIds?: ResultCodecIds;
};

export function numericOperationEntry<
  CT extends CodecTypesBase,
  ResultCodecIds extends Readonly<Record<string, string>> = SameCodecIds<NumericCodecId<CT>>,
>(
  node: (self: AnyExpression, other: AnyExpression) => AnyExpression,
  resultCodecId?: (codecId: string) => string | undefined,
): NumericOperationEntry<CT, ResultCodecIds> {
  const impl = (self: Expression<ScopeField>, other: unknown): Expression<ScopeField> => {
    const codecId = resultCodecId?.(self.returnType.codecId);
    const ast = node(self.buildAst(), toExpr(other, codecOf(self)));
    return {
      returnType: {
        codecId: codecId ?? self.returnType.codecId,
        nullable: self.returnType.nullable || (isExpression(other) && other.returnType.nullable),
        ...ifDefined('codec', codecId === undefined ? self.returnType.codec : { codecId }),
      },
      buildAst: () => ast,
    };
  };
  return {
    impl: blindCast<
      NumericOperationEntry<CT, ResultCodecIds>['impl'],
      'one implementation serves both generic overloads: nullability is read from the arguments, and the result codec from resultCodecId, which the target writes to agree with ResultCodecIds'
    >(impl),
  };
}
