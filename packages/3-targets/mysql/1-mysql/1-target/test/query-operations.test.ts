import { BinaryExpr, ColumnRef, ParamRef } from '@internal/sql-relational-core/ast';
import { ExpressionImpl } from '@internal/sql-relational-core/expression';
import { describe, expect, it } from 'vitest';
import { mysqlQueryOperations } from '../src/core/query-operations';

describe('the MySQL arithmetic operations', () => {
  it.each([
    ['add', 'add', 'mysql/int@1', 'mysql/int@1'],
    ['subtract', 'subtract', 'mysql/int@1', 'mysql/int@1'],
    ['multiply', 'multiply', 'mysql/decimal@1', 'mysql/decimal@1'],
    ['divide', 'divide', 'mysql/int@1', 'mysql/decimal@1'],
    ['divide', 'divide', 'mysql/decimal@1', 'mysql/decimal@1'],
    ['divide', 'divide', 'mysql/double@1', 'mysql/double@1'],
    ['integerDivide', 'integerDivide', 'mysql/int@1', 'mysql/int@1'],
  ] as const)(
    '%s builds a %s node on %s and returns %s, with no self',
    (name, op, self, codecId) => {
      const entry = mysqlQueryOperations()[name];
      const column = { codecId: self, nullable: true, codec: { codecId: self } };
      const result = entry.impl(new ExpressionImpl(ColumnRef.of('t', 'c'), column), 3);

      expect(entry).not.toHaveProperty('self');
      expect(result.buildAst()).toEqual(
        new BinaryExpr(op, ColumnRef.of('t', 'c'), ParamRef.of(3, { codec: { codecId: self } })),
      );
      expect(result.returnType).toEqual({ codecId, nullable: true, codec: { codecId } });
    },
  );
});
