import type {
  QueryOperationTypesFunction,
  SqlQueryOperationTypes,
} from '@internal/sql-contract/types';
import type { CodecTypesBase } from '@internal/sql-relational-core/expression';
import type {
  NumericOperationEntry,
  SameCodecIds,
} from '@internal/sql-relational-core/query-operations';

type IntegerCodecId =
  | 'sqlite/integer@1'
  | 'sqlite/bigint@1'
  | 'sqlite/bigintnumber@1'
  | 'sql/int@1';

export type QueryOperationTypes<CT extends CodecTypesBase> = SqlQueryOperationTypes<
  CT,
  {
    readonly add: NumericOperationEntry<CT>;
    readonly subtract: NumericOperationEntry<CT>;
    readonly multiply: NumericOperationEntry<CT>;
    readonly divide: NumericOperationEntry<
      CT,
      { readonly [K in IntegerCodecId | 'sqlite/real@1' | 'sql/float@1']: 'sqlite/real@1' }
    >;
    readonly integerDivide: NumericOperationEntry<CT, SameCodecIds<IntegerCodecId>>;
  }
>;

export interface QueryOperationTypesForCodecs extends QueryOperationTypesFunction {
  readonly queryOperationTypes: QueryOperationTypes<this['codecTypes']>;
}
