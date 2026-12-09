import type {
  QueryOperationTypesFunction,
  SqlQueryOperationTypes,
} from '@internal/sql-contract/types';
import type { CodecTypesBase } from '@internal/sql-relational-core/expression';
import type {
  NumericOperationEntry,
  SameCodecIds,
} from '@internal/sql-relational-core/query-operations';

type IntegerCodecId = 'mysql/int@1' | 'mysql/bigint@1' | 'mysql/bigintnumber@1';

type QuotientCodecIds = {
  readonly [K in
    | IntegerCodecId
    | 'mysql/decimal@1'
    | 'mysql/decimal-bigdecimal@1'
    | 'mysql/double@1']: K extends 'mysql/double@1' | 'mysql/decimal-bigdecimal@1'
    ? K
    : 'mysql/decimal@1';
};

export type QueryOperationTypes<CT extends CodecTypesBase> = SqlQueryOperationTypes<
  CT,
  {
    readonly add: NumericOperationEntry<CT>;
    readonly subtract: NumericOperationEntry<CT>;
    readonly multiply: NumericOperationEntry<CT>;
    readonly divide: NumericOperationEntry<CT, QuotientCodecIds>;
    readonly integerDivide: NumericOperationEntry<CT, SameCodecIds<IntegerCodecId>>;
  }
>;

export interface QueryOperationTypesForCodecs extends QueryOperationTypesFunction {
  readonly queryOperationTypes: QueryOperationTypes<this['codecTypes']>;
}
