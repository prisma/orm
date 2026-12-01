import { ColumnRef, OperationExpr, ParamRef } from '@internal/sql-relational-core/ast';
import { ExpressionImpl } from '@internal/sql-relational-core/expression';
import { describe, expect, it } from 'vitest';
import { mysqlQueryOperations } from '../src/core/query-operations';

describe('the MySQL division operations', () => {
  it.each([
    ['divide', 'mysql/int@1', '({{self}} / {{arg0}})', 'mysql/decimal@1'],
    ['divide', 'mysql/decimal@1', '({{self}} / {{arg0}})', 'mysql/decimal@1'],
    ['divide', 'mysql/double@1', '({{self}} / {{arg0}})', 'mysql/double@1'],
    ['integerDivide', 'mysql/int@1', '({{self}} DIV {{arg0}})', 'mysql/int@1'],
  ] as const)(
    '%s on %s renders %s and returns %s, with no self',
    (name, self, template, codecId) => {
      const entry = mysqlQueryOperations()[name];
      const column = { codecId: self, nullable: true, codec: { codecId: self } };
      const returns = { codecId, nullable: true, codec: { codecId } };

      expect(entry).not.toHaveProperty('self');
      expect(entry.impl(new ExpressionImpl(ColumnRef.of('t', 'c'), column), 3).buildAst()).toEqual(
        new OperationExpr({
          method: name,
          self: ColumnRef.of('t', 'c'),
          args: [ParamRef.of(3, { codec: { codecId: self } })],
          returns,
          lowering: { targetFamily: 'sql', template },
        }),
      );
    },
  );
});
