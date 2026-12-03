import { BinaryExpr, CastExpr, ColumnRef, ParamRef } from '@internal/sql-relational-core/ast';
import { ExpressionImpl } from '@internal/sql-relational-core/expression';
import { describe, expect, it } from 'vitest';
import { sqliteQueryOperations } from '../src/core/query-operations';

const integer = {
  codecId: 'sqlite/integer@1',
  nullable: true,
  codec: { codecId: 'sqlite/integer@1' },
};
const views = ColumnRef.of('post', 'views');
const three = ParamRef.of(3, { codec: { codecId: 'sqlite/integer@1' } });

function call(name: keyof ReturnType<typeof sqliteQueryOperations>) {
  const entry = sqliteQueryOperations()[name];
  expect(entry).not.toHaveProperty('self');
  return entry.impl(new ExpressionImpl(views, integer), 3);
}

describe('the SQLite arithmetic operations', () => {
  it.each(['add', 'subtract', 'multiply'] as const)(
    '%s builds a node of its operator and returns the first argument codec',
    (name) => {
      const result = call(name);

      expect(result.buildAst()).toEqual(new BinaryExpr(name, views, three));
      expect(result.returnType).toEqual(integer);
    },
  );

  it('divide casts the first argument to REAL and returns a real', () => {
    const result = call('divide');

    expect(result.buildAst()).toEqual(new BinaryExpr('divide', CastExpr.as(views, 'REAL'), three));
    expect(result.returnType).toEqual({
      codecId: 'sqlite/real@1',
      nullable: true,
      codec: { codecId: 'sqlite/real@1' },
    });
  });

  it('integerDivide casts the second argument to INTEGER and keeps the first argument codec', () => {
    const result = call('integerDivide');

    expect(result.buildAst()).toEqual(
      new BinaryExpr('divide', views, CastExpr.as(three, 'INTEGER')),
    );
    expect(result.returnType).toEqual(integer);
  });
});
