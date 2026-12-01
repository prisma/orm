import { ColumnRef, OperationExpr, ParamRef } from '@internal/sql-relational-core/ast';
import { ExpressionImpl } from '@internal/sql-relational-core/expression';
import { describe, expect, it } from 'vitest';
import { sqliteQueryOperations } from '../src/core/query-operations';

const integer = {
  codecId: 'sqlite/integer@1',
  nullable: true,
  codec: { codecId: 'sqlite/integer@1' },
};

describe('the SQLite division operations', () => {
  it.each([
    ['divide', '(CAST({{self}} AS REAL) / {{arg0}})', 'sqlite/real@1'],
    ['integerDivide', '({{self}} / CAST({{arg0}} AS INTEGER))', 'sqlite/integer@1'],
  ] as const)('%s renders %s, returns %s and has no self', (name, template, codecId) => {
    const entry = sqliteQueryOperations()[name];
    const returns = { codecId, nullable: true, codec: { codecId } };

    expect(entry).not.toHaveProperty('self');
    expect(
      entry.impl(new ExpressionImpl(ColumnRef.of('post', 'views'), integer), 3).buildAst(),
    ).toEqual(
      new OperationExpr({
        method: name,
        self: ColumnRef.of('post', 'views'),
        args: [ParamRef.of(3, { codec: { codecId: 'sqlite/integer@1' } })],
        returns,
        lowering: { targetFamily: 'sql', template },
      }),
    );
  });
});
