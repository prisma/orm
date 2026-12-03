import {
  type AnyExpression,
  BinaryExpr,
  ColumnRef,
  LiteralExpr,
  ProjectionItem,
  SelectAst,
  TableSource,
} from '@internal/sql-relational-core/ast';
import { createMysqlBuiltinCodecLookup } from '@internal/target-mysql/codecs';
import { mysqlTargetDescriptorMetaRuntime } from '@internal/target-mysql/descriptor-meta-runtime';
import { describe, expect, it } from 'vitest';
import { MysqlSqlRenderer } from '../src/core/sql-renderer';

const renderer = new MysqlSqlRenderer(
  createMysqlBuiltinCodecLookup(),
  mysqlTargetDescriptorMetaRuntime,
);

const id = ColumnRef.of('post', 'id');
const value = (n: number) => LiteralExpr.of(n);

function selectValue(expr: AnyExpression): string {
  const ast = SelectAst.from(TableSource.named('post')).withProjection([
    ProjectionItem.of('value', expr),
  ]);
  return renderer.render(ast, undefined).sql;
}

describe('MySQL renderer arithmetic', () => {
  it.each([
    ['add', '+'],
    ['subtract', '-'],
    ['multiply', '*'],
    ['divide', '/'],
    ['integerDivide', 'DIV'],
  ] as const)('renders %s as %s', (op, token) => {
    expect(selectValue(new BinaryExpr(op, id, value(2)))).toBe(
      `SELECT \`post\`.\`id\` ${token} 2 AS \`value\` FROM \`post\``,
    );
  });

  it('groups an inner operation on the left', () => {
    expect(
      selectValue(new BinaryExpr('multiply', new BinaryExpr('add', id, value(1)), value(2))),
    ).toBe('SELECT (`post`.`id` + 1) * 2 AS `value` FROM `post`');
  });

  it('groups an inner operation on the right', () => {
    expect(
      selectValue(new BinaryExpr('subtract', id, new BinaryExpr('subtract', id, value(1)))),
    ).toBe('SELECT `post`.`id` - (`post`.`id` - 1) AS `value` FROM `post`');
  });

  it('groups an operation compared in a where', () => {
    const ast = SelectAst.from(TableSource.named('post'))
      .withProjection([ProjectionItem.of('id', id)])
      .withWhere(BinaryExpr.gt(new BinaryExpr('add', id, value(1)), value(10)));

    expect(renderer.render(ast, undefined).sql).toBe(
      'SELECT `post`.`id` AS `id` FROM `post` WHERE (`post`.`id` + 1) > 10',
    );
  });
});
