import { BinaryExpr, CastExpr, ColumnRef, ParamRef } from '@internal/sql-relational-core/ast';
import { ExpressionImpl } from '@internal/sql-relational-core/family-wiring';
import { describe, expect, it } from 'vitest';
import { sqliteQueryOperations } from '../src/core/query-operations';

type CT = {
  'sqlite/integer@1': { input: number; output: number; traits: 'equality' | 'order' | 'numeric' };
};

const integer = {
  codecId: 'sqlite/integer@1' as const,
  nullable: true as const,
  codec: { codecId: 'sqlite/integer@1' },
};
const views = ColumnRef.of('post', 'views');
const three = ParamRef.of(3, { codec: { codecId: 'sqlite/integer@1' } });
const column = () => new ExpressionImpl(views, integer);
const operations = sqliteQueryOperations<CT>();

describe('the SQLite arithmetic operations', () => {
  it.each([
    ['add', operations.add, operations.add.impl(column(), 3)],
    ['subtract', operations.subtract, operations.subtract.impl(column(), 3)],
    ['multiply', operations.multiply, operations.multiply.impl(column(), 3)],
  ] as const)(
    '%s builds a node of its operator and returns the first argument codec',
    (name, entry, result) => {
      expect(entry).not.toHaveProperty('self');
      expect(result.buildAst()).toEqual(new BinaryExpr(name, views, three));
      expect(result.returnType).toEqual(integer);
    },
  );

  it('divide casts the first argument to REAL and returns a real', () => {
    const result = operations.divide.impl(column(), 3);

    expect(operations.divide).not.toHaveProperty('self');
    expect(result.buildAst()).toEqual(new BinaryExpr('divide', CastExpr.as(views, 'REAL'), three));
    expect(result.returnType).toEqual({
      codecId: 'sqlite/real@1',
      nullable: true,
      codec: { codecId: 'sqlite/real@1' },
    });
  });

  it('integerDivide casts both arguments to INTEGER and keeps the first argument codec', () => {
    const result = operations.integerDivide.impl(column(), 3);

    expect(operations.integerDivide).not.toHaveProperty('self');
    expect(result.buildAst()).toEqual(
      new BinaryExpr('divide', CastExpr.as(views, 'INTEGER'), CastExpr.as(three, 'INTEGER')),
    );
    expect(result.returnType).toEqual(integer);
  });
});
