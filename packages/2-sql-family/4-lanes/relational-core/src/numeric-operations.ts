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

export type NumericOperationEntry<
  CT extends CodecTypesBase,
  ResultCodecIds extends Readonly<Record<string, string>> = SameCodecIds<NumericCodecId<CT>>,
> = {
  readonly impl: {
    <CodecId extends keyof ResultCodecIds & string, Nullable extends boolean>(
      self: Expression<{ codecId: CodecId; nullable: Nullable; many?: never }>,
      other: NoInfer<
        | Expression<{ codecId: CodecId; nullable: false; many?: never }>
        | CodecValue<CodecId, false, CT>
      >,
    ): Expression<{ codecId: ResultCodecIds[CodecId]; nullable: Nullable }>;
    <CodecId extends keyof ResultCodecIds & string, Nullable extends boolean>(
      self: Expression<{ codecId: CodecId; nullable: Nullable; many?: never }>,
      other: NoInfer<Expression<{ codecId: CodecId; nullable: boolean; many?: never }>>,
    ): Expression<{ codecId: ResultCodecIds[CodecId]; nullable: true }>;
  };
};

export type NumericOperationRuntimeEntry = {
  readonly impl: (self: Expression<ScopeField>, other: unknown) => Expression<ScopeField>;
};

export function numericOperationEntry(
  node: (self: AnyExpression, other: AnyExpression) => AnyExpression,
  resultCodecId?: (codecId: string) => string,
): NumericOperationRuntimeEntry {
  return {
    impl: (self, other) => {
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
    },
  };
}
