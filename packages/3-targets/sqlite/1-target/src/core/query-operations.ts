import { BinaryExpr, CastExpr } from '@internal/sql-relational-core/ast';
import type { CodecTypesBase } from '@internal/sql-relational-core/expression';
import { numericOperationEntry } from '@internal/sql-relational-core/query-operations';
import type { QueryOperationTypes } from '../types/operation-types';
import { SQLITE_REAL_CODEC_ID } from './codec-ids';

export function sqliteQueryOperations<CT extends CodecTypesBase>(): QueryOperationTypes<CT> {
  return {
    add: numericOperationEntry((self, other) => new BinaryExpr('add', self, other)),
    subtract: numericOperationEntry((self, other) => new BinaryExpr('subtract', self, other)),
    multiply: numericOperationEntry((self, other) => new BinaryExpr('multiply', self, other)),
    divide: numericOperationEntry(
      (self, other) => new BinaryExpr('divide', CastExpr.as(self, 'REAL'), other),
      () => SQLITE_REAL_CODEC_ID,
    ),
    integerDivide: numericOperationEntry(
      (self, other) =>
        new BinaryExpr('divide', CastExpr.as(self, 'INTEGER'), CastExpr.as(other, 'INTEGER')),
    ),
  };
}
