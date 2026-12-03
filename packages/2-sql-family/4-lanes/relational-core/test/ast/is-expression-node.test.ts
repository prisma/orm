import { describe, expect, it } from 'vitest';
import { isExpressionNode } from '../../src/ast/expression-node';
import { ColumnRef, isWhereExpr, SelectAst, TableSource } from '../../src/ast/types';
import { ExpressionImpl } from '../../src/expression-impl';

describe('isExpressionNode', () => {
  it('recognises an expression node by its kind, including one isWhereExpr does not know', () => {
    const column = ColumnRef.of('users', 'id');
    expect({
      isExpressionNode: isExpressionNode(column),
      isWhereExpr: isWhereExpr(column),
    }).toEqual({ isExpressionNode: true, isWhereExpr: false });
  });

  it('refuses a builder expression, a query syntax tree and an object with an accept method', () => {
    const builderExpression = new ExpressionImpl(ColumnRef.of('users', 'id'), {
      codecId: 'pg/int4@1',
      nullable: false,
    });
    const query = SelectAst.from(TableSource.named('users'));
    const visitable = { accept: () => undefined };
    expect([builderExpression, query, visitable].map(isExpressionNode)).toEqual([
      false,
      false,
      false,
    ]);
  });
});
