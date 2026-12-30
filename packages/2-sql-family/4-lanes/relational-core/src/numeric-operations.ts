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
 * A numeric operation. `Result` is intersected with each result of `impl`, so a lane can add its own members to the expression, as the ORM adds `asc()` and `desc()`; a target leaves it `unknown`.
 */
export type NumericOperationEntry<
  CT extends CodecTypesBase,
  ResultCodecIds extends Readonly<Record<string, string>> = SameCodecIds<NumericCodecId<CT>>,
  Result = unknown,
> = {
  readonly impl: {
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
  /**
   * Type only: marks the entry as a numeric operation and gives the result codec of each operand codec. A lane that wraps `impl`'s result rebuilds it as `NumericOperationEntry<CT, ResultCodecIds, Result>['impl']`, as TypeScript reads a generic signature's type parameters at their constraints.
   */
  readonly numericResultCodecIds?: ResultCodecIds;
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
