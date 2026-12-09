import { BinaryExpr } from '@internal/sql-relational-core/ast';
import type { CodecTypesBase } from '@internal/sql-relational-core/expression';
import { numericOperationEntry } from '@internal/sql-relational-core/query-operations';
import type { QueryOperationTypes } from '../types/operation-types';
import {
  MYSQL_DECIMAL_BIGDECIMAL_CODEC_ID,
  MYSQL_DECIMAL_CODEC_ID,
  MYSQL_DOUBLE_CODEC_ID,
} from './codec-ids';

export function mysqlQueryOperations<CT extends CodecTypesBase>(): QueryOperationTypes<CT> {
  return {
    add: numericOperationEntry((self, other) => new BinaryExpr('add', self, other)),
    subtract: numericOperationEntry((self, other) => new BinaryExpr('subtract', self, other)),
    multiply: numericOperationEntry((self, other) => new BinaryExpr('multiply', self, other)),
    divide: numericOperationEntry(
      (self, other) => new BinaryExpr('divide', self, other),
      (codecId) =>
        codecId === MYSQL_DOUBLE_CODEC_ID || codecId === MYSQL_DECIMAL_BIGDECIMAL_CODEC_ID
          ? codecId
          : MYSQL_DECIMAL_CODEC_ID,
    ),
    integerDivide: numericOperationEntry(
      (self, other) => new BinaryExpr('integerDivide', self, other),
    ),
  };
}
