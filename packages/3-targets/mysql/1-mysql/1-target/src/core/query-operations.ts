import { BinaryExpr } from '@internal/sql-relational-core/ast';
import {
  type NumericOperationRuntimeEntry,
  numericOperationEntry,
} from '@internal/sql-relational-core/query-operations';
import { MYSQL_DECIMAL_CODEC_ID, MYSQL_DOUBLE_CODEC_ID } from './codec-ids';

export function mysqlQueryOperations(): {
  readonly add: NumericOperationRuntimeEntry;
  readonly subtract: NumericOperationRuntimeEntry;
  readonly multiply: NumericOperationRuntimeEntry;
  readonly divide: NumericOperationRuntimeEntry;
  readonly integerDivide: NumericOperationRuntimeEntry;
} {
  return {
    add: numericOperationEntry((self, other) => new BinaryExpr('add', self, other)),
    subtract: numericOperationEntry((self, other) => new BinaryExpr('subtract', self, other)),
    multiply: numericOperationEntry((self, other) => new BinaryExpr('multiply', self, other)),
    divide: numericOperationEntry(
      (self, other) => new BinaryExpr('divide', self, other),
      (codecId) =>
        codecId === MYSQL_DOUBLE_CODEC_ID ? MYSQL_DOUBLE_CODEC_ID : MYSQL_DECIMAL_CODEC_ID,
    ),
    integerDivide: numericOperationEntry(
      (self, other) => new BinaryExpr('integerDivide', self, other),
    ),
  };
}
