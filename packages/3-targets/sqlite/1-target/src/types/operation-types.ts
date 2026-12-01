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

type IntegerCodecId = 'sqlite/integer@1' | 'sqlite/bigint@1' | 'sqlite/bigintnumber@1';

export interface SqliteDivide<CT extends CodecTypesBase> extends OperationMethod {
  readonly method: NumericMethod<this['codecId'], this['nullable'], CT, 'sqlite/real@1'>;
}

export type QueryOperationTypes<CT extends CodecTypesBase> = SqlQueryOperationTypes<
  CT,
  {
    readonly divide: {
      readonly impl: OperationImpl<
        SqliteDivide<CodecValueTypes<CT>>,
        IntegerCodecId | 'sqlite/real@1'
      >;
      readonly fieldMethod?: SqliteDivide<CodecValueTypes<CT>>;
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
