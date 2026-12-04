import type { SqlStorage } from '@internal/sql-contract/types';
import {
  type AnyExpression,
  BinaryExpr,
  CastExpr,
  ColumnRef,
  LiteralExpr,
  OperationExpr,
  ProjectionItem,
  SelectAst,
  TableSource,
} from '@internal/sql-relational-core/ast';
import { sqliteCodecDescriptorRegistry } from '@internal/target-sqlite/codecs';
import { createContract } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { renderLoweredSql } from '../src/core/adapter';
import type { SqliteContract } from '../src/core/types';

const contract: SqliteContract = {
  ...createContract<SqlStorage>({ target: 'sqlite', targetFamily: 'sql' }),
  target: 'sqlite',
};

const id = ColumnRef.of('post', 'id');
const value = (n: number) => LiteralExpr.of(n);

function lowerSql(ast: SelectAst): string {
  return renderLoweredSql(ast, contract, sqliteCodecDescriptorRegistry).sql;
}

function selectValue(expr: AnyExpression): string {
  return lowerSql(
    SelectAst.from(TableSource.named('post')).withProjection([ProjectionItem.of('value', expr)]),
  );
}

function operation(template: string, self: AnyExpression) {
  return new OperationExpr({
    method: 'op',
    self,
    args: [],
    returns: { codecId: 'sqlite/integer@1', nullable: false },
    lowering: { targetFamily: 'sql', template },
  });
}

function selectWhere(condition: AnyExpression): string {
  const ast = SelectAst.from(TableSource.named('post'))
    .withProjection([ProjectionItem.of('id', id)])
    .withWhere(condition);
  return lowerSql(ast);
}

describe('SQLite adapter arithmetic', () => {
  it.each([
    ['add', '+'],
    ['subtract', '-'],
    ['multiply', '*'],
    ['divide', '/'],
  ] as const)('renders %s as %s, in its own parentheses', (op, token) => {
    expect(selectValue(new BinaryExpr(op, id, value(2)))).toBe(
      `SELECT ("post"."id" ${token} 2) AS "value" FROM "post"`,
    );
  });

  it('renders a cast the target built inside a division as it is', () => {
    expect(
      selectValue(new BinaryExpr('divide', CastExpr.as(id, 'REAL'), CastExpr.as(id, 'INTEGER'))),
    ).toBe(
      'SELECT (CAST("post"."id" AS REAL) / CAST("post"."id" AS INTEGER)) AS "value" FROM "post"',
    );
  });

  it('keeps the grouping of an inner operation on the left', () => {
    expect(
      selectValue(new BinaryExpr('multiply', new BinaryExpr('add', id, value(1)), value(2))),
    ).toBe('SELECT (("post"."id" + 1) * 2) AS "value" FROM "post"');
  });

  it('keeps the grouping of an inner operation on the right', () => {
    expect(
      selectValue(new BinaryExpr('subtract', id, new BinaryExpr('subtract', id, value(1)))),
    ).toBe('SELECT ("post"."id" - ("post"."id" - 1)) AS "value" FROM "post"');
  });

  it('renders a comparison and an operation each in their own parentheses, at the top level and nested', () => {
    expect(selectWhere(BinaryExpr.gt(id, value(10)))).toBe(
      'SELECT "post"."id" AS "id" FROM "post" WHERE ("post"."id" > 10)',
    );
    expect(selectValue(operation('{{self}} * 2', id))).toBe(
      'SELECT ("post"."id" * 2) AS "value" FROM "post"',
    );
    expect(selectWhere(BinaryExpr.gt(operation('{{self}} * 2', id), value(10)))).toBe(
      'SELECT "post"."id" AS "id" FROM "post" WHERE (("post"."id" * 2) > 10)',
    );
    expect(selectWhere(operation('NOT {{self}}', BinaryExpr.gt(id, value(10))))).toBe(
      'SELECT "post"."id" AS "id" FROM "post" WHERE (NOT ("post"."id" > 10))',
    );
  });

  it('refuses an operator it has no token for, such as integerDivide', () => {
    expect(() => selectValue(new BinaryExpr('integerDivide', id, value(2)))).toThrow(
      expect.objectContaining({
        code: 'RUNTIME.AST_UNSUPPORTED',
        message: expect.stringContaining('"integerDivide"'),
      }),
    );
  });
});
