import type {
  QueryOperationTypesFunction,
  SqlQueryOperationTypes,
} from '@internal/sql-contract/types';
import { ifDefined } from '@internal/utils/defined';
import {
  buildOperation,
  type CodecTypesBase,
  type CodecValue,
  codecOf,
  type Expression,
  isExpression,
  type ScopeField,
  type TraitExpression,
  toExpr,
} from './expression';

type NumericCodecId<CT extends CodecTypesBase> = Extract<
  TraitExpression<readonly ['numeric'], false, CT>,
  Expression<ScopeField>
>['returnType']['codecId'];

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

export type SqlFamilyQueryOperationTypes<CT extends CodecTypesBase> = SqlQueryOperationTypes<
  CT,
  {
    readonly add: NumericOperationEntry<CT>;
    readonly subtract: NumericOperationEntry<CT>;
    readonly multiply: NumericOperationEntry<CT>;
  }
>;

export interface SqlFamilyQueryOperationTypesForCodecs extends QueryOperationTypesFunction {
  readonly queryOperationTypes: SqlFamilyQueryOperationTypes<this['codecTypes']>;
}

export type SqlFamilyQueryOperationEntry = {
  readonly impl: (self: Expression<ScopeField>, other: unknown) => Expression<ScopeField>;
};

export function numericOperationEntry(
  method: string,
  template: string,
  resultCodecId?: (codecId: string) => string,
): SqlFamilyQueryOperationEntry {
  return {
    impl: (self, other) => {
      const codecId = resultCodecId?.(self.returnType.codecId);
      return buildOperation({
        method,
        args: [self.buildAst(), toExpr(other, codecOf(self))],
        returns: {
          codecId: codecId ?? self.returnType.codecId,
          nullable: self.returnType.nullable || (isExpression(other) && other.returnType.nullable),
          ...ifDefined('codec', codecId === undefined ? self.returnType.codec : { codecId }),
        },
        lowering: { targetFamily: 'sql', template },
      });
    },
  };
}

export function sqlFamilyQueryOperations(): Readonly<
  Record<keyof SqlFamilyQueryOperationTypes<CodecTypesBase>, SqlFamilyQueryOperationEntry>
> {
  return {
    add: numericOperationEntry('add', '({{self}} + {{arg0}})'),
    subtract: numericOperationEntry('subtract', '({{self}} - {{arg0}})'),
    multiply: numericOperationEntry('multiply', '({{self}} * {{arg0}})'),
  };
}
