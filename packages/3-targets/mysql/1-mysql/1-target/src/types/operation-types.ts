import type {
  OperationMethod,
  QueryOperationTypesFunction,
  SqlQueryOperationTypes,
} from '@internal/sql-contract/types';
import type { CodecTypesBase } from '@internal/sql-relational-core/expression';
import type {
  CodecValueTypes,
  NumericMethod,
  NumericOperation,
  OperationImpl,
} from '@internal/sql-relational-core/query-operations';

type IntegerCodecId = 'mysql/int@1' | 'mysql/bigint@1' | 'mysql/bigintnumber@1';

type QuotientCodecId<CodecId extends string> = CodecId extends 'mysql/double@1'
  ? 'mysql/double@1'
  : 'mysql/decimal@1';

export interface MysqlDivide<CT extends CodecTypesBase> extends OperationMethod {
  readonly method: NumericMethod<
    this['codecId'],
    this['nullable'],
    CT,
    QuotientCodecId<this['codecId']>
  >;
}

export type QueryOperationTypes<CT extends CodecTypesBase> = SqlQueryOperationTypes<
  CT,
  {
    readonly divide: {
      readonly impl: OperationImpl<
        MysqlDivide<CodecValueTypes<CT>>,
        IntegerCodecId | 'mysql/decimal@1' | 'mysql/double@1'
      >;
      readonly fieldMethod?: MysqlDivide<CodecValueTypes<CT>>;
    };
    readonly integerDivide: {
      readonly impl: OperationImpl<NumericOperation<CodecValueTypes<CT>>, IntegerCodecId>;
      readonly fieldMethod?: NumericOperation<CodecValueTypes<CT>>;
    };
  }
>;

export interface QueryOperationTypesForCodecs extends QueryOperationTypesFunction {
  readonly queryOperationTypes: QueryOperationTypes<this['codecTypes']>;
}
