import type {
  ApplyOperationMethod,
  OperationMethod,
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

export type NumericMethod<
  CodecId extends string,
  Nullable extends boolean,
  CT extends CodecTypesBase,
  ResultCodecId extends string = CodecId,
> = {
  (
    other:
      | Expression<{ codecId: CodecId; nullable: false; many?: never }>
      | CodecValue<CodecId, false, CT>,
  ): Expression<{ codecId: ResultCodecId; nullable: Nullable }>;
  (
    other: Expression<{ codecId: CodecId; nullable: boolean; many?: never }>,
  ): Expression<{ codecId: ResultCodecId; nullable: true }>;
};

export interface NumericOperation<CT extends CodecTypesBase> extends OperationMethod {
  readonly method: NumericMethod<this['codecId'], this['nullable'], CT>;
}

type MethodOverloads<Method> = Method extends {
  (...args: infer A1): infer R1;
  (...args: infer A2): infer R2;
}
  ? readonly [readonly [A1, R1], readonly [A2, R2]]
  : never;

type Overloads<
  Declaration extends OperationMethod,
  CodecId extends string,
  Nullable extends boolean,
> = MethodOverloads<ApplyOperationMethod<Declaration, CodecId, Nullable>>;

export type OperationImpl<Declaration extends OperationMethod, SelfCodecId extends string> = {
  <CodecId extends SelfCodecId, Nullable extends boolean>(
    self: Expression<{ codecId: CodecId; nullable: Nullable; many?: never }>,
    ...args: Overloads<Declaration, CodecId, Nullable>[0][0]
  ): Overloads<Declaration, CodecId, Nullable>[0][1];
  <CodecId extends SelfCodecId, Nullable extends boolean>(
    self: Expression<{ codecId: CodecId; nullable: Nullable; many?: never }>,
    ...args: Overloads<Declaration, CodecId, Nullable>[1][0]
  ): Overloads<Declaration, CodecId, Nullable>[1][1];
};

export type CodecValueTypes<CT extends CodecTypesBase> = {
  readonly [CodecId in keyof CT]: Pick<CT[CodecId], 'input' | 'output'>;
};

export type NumericOperationEntry<CT extends CodecTypesBase> = {
  readonly impl: OperationImpl<NumericOperation<CodecValueTypes<CT>>, NumericCodecId<CT>>;
  readonly fieldMethod?: NumericOperation<CodecValueTypes<CT>>;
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
