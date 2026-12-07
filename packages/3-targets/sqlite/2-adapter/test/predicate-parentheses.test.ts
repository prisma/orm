import type { SqlStorage } from '@internal/sql-contract/types';
import {
  AndExpr,
  type AnyExpression,
  BinaryExpr,
  ColumnRef,
  ExistsExpr,
  LiteralExpr,
  NotExpr,
  NullCheckExpr,
  OperationExpr,
  ProjectionItem,
  RawExpr,
  SelectAst,
  SubqueryExpr,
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

function selectWhere(condition: AnyExpression): string {
  const ast = SelectAst.from(TableSource.named('post'))
    .withProjection([ProjectionItem.of('id', id)])
    .withWhere(condition);
  return lowerSql(ast);
}

const subquery = SelectAst.from(TableSource.named('post')).withProjection([
  ProjectionItem.of('id', id),
]);
const gt = BinaryExpr.gt(id, value(10));

describe('SQLite adapter: each predicate renders its own parentheses', () => {
  it('renders a null check in its own parentheses, at the top level and nested', () => {
    expect(selectWhere(NullCheckExpr.isNull(id))).toBe(
      'SELECT "post"."id" AS "id" FROM "post" WHERE ("post"."id" IS NULL)',
    );
    expect(selectWhere(NullCheckExpr.isNotNull(id))).toBe(
      'SELECT "post"."id" AS "id" FROM "post" WHERE ("post"."id" IS NOT NULL)',
    );
    expect(selectWhere(AndExpr.of([NullCheckExpr.isNull(id), gt]))).toBe(
      'SELECT "post"."id" AS "id" FROM "post" WHERE (("post"."id" IS NULL) AND ("post"."id" > 10))',
    );
    expect(selectWhere(NullCheckExpr.isNull(gt))).toBe(
      'SELECT "post"."id" AS "id" FROM "post" WHERE (("post"."id" > 10) IS NULL)',
    );
  });

  it('renders NOT in its own parentheses and adds none around its operand', () => {
    expect(selectWhere(new NotExpr(gt))).toBe(
      'SELECT "post"."id" AS "id" FROM "post" WHERE (NOT ("post"."id" > 10))',
    );
    expect(selectWhere(new NotExpr(NullCheckExpr.isNull(id)))).toBe(
      'SELECT "post"."id" AS "id" FROM "post" WHERE (NOT ("post"."id" IS NULL))',
    );
    expect(selectWhere(new NotExpr(ExistsExpr.exists(subquery)))).toBe(
      'SELECT "post"."id" AS "id" FROM "post" WHERE (NOT (EXISTS (SELECT "post"."id" AS "id" FROM "post")))',
    );
    expect(selectWhere(new NotExpr(new NotExpr(gt)))).toBe(
      'SELECT "post"."id" AS "id" FROM "post" WHERE (NOT (NOT ("post"."id" > 10)))',
    );
    expect(selectWhere(AndExpr.of([new NotExpr(gt), gt]))).toBe(
      'SELECT "post"."id" AS "id" FROM "post" WHERE ((NOT ("post"."id" > 10)) AND ("post"."id" > 10))',
    );
  });

  it('renders EXISTS and NOT EXISTS in their own parentheses, at the top level and nested', () => {
    expect(selectWhere(ExistsExpr.exists(subquery))).toBe(
      'SELECT "post"."id" AS "id" FROM "post" WHERE (EXISTS (SELECT "post"."id" AS "id" FROM "post"))',
    );
    expect(selectWhere(ExistsExpr.notExists(subquery))).toBe(
      'SELECT "post"."id" AS "id" FROM "post" WHERE (NOT EXISTS (SELECT "post"."id" AS "id" FROM "post"))',
    );
    expect(selectWhere(AndExpr.of([ExistsExpr.exists(subquery), gt]))).toBe(
      'SELECT "post"."id" AS "id" FROM "post" WHERE ((EXISTS (SELECT "post"."id" AS "id" FROM "post")) AND ("post"."id" > 10))',
    );
  });

  it('writes a subquery operand in the parentheses of the subquery alone', () => {
    expect(selectWhere(BinaryExpr.eq(SubqueryExpr.of(subquery), id))).toBe(
      'SELECT "post"."id" AS "id" FROM "post" WHERE ((SELECT "post"."id" AS "id" FROM "post") = "post"."id")',
    );
  });
});

const rawBool = new RawExpr({
  parts: ['"post"."flag" OR ', id, ' > 1'],
  returns: { codecId: 'sqlite/boolean@1', nullable: false },
});
const rawInt = new RawExpr({
  parts: [id, ' + 1'],
  returns: { codecId: 'sqlite/integer@1', nullable: false },
});

describe('SQLite adapter: a raw SQL expression renders its own parentheses', () => {
  it('at the top level', () => {
    expect(selectWhere(rawBool)).toBe(
      'SELECT "post"."id" AS "id" FROM "post" WHERE ("post"."flag" OR "post"."id" > 1)',
    );
  });

  it('as an operand of a comparison, on each side', () => {
    expect(selectWhere(BinaryExpr.gt(rawInt, value(10)))).toBe(
      'SELECT "post"."id" AS "id" FROM "post" WHERE (("post"."id" + 1) > 10)',
    );
    expect(selectWhere(BinaryExpr.gt(value(10), rawInt))).toBe(
      'SELECT "post"."id" AS "id" FROM "post" WHERE (10 > ("post"."id" + 1))',
    );
  });

  it('under NOT and under a null check', () => {
    expect(selectWhere(new NotExpr(rawBool))).toBe(
      'SELECT "post"."id" AS "id" FROM "post" WHERE (NOT ("post"."flag" OR "post"."id" > 1))',
    );
    expect(selectWhere(NullCheckExpr.isNull(rawBool))).toBe(
      'SELECT "post"."id" AS "id" FROM "post" WHERE (("post"."flag" OR "post"."id" > 1) IS NULL)',
    );
  });

  it('as an argument of an operation', () => {
    const operation = new OperationExpr({
      method: 'op',
      self: id,
      args: [rawInt],
      returns: { codecId: 'sqlite/integer@1', nullable: false },
      lowering: { targetFamily: 'sql', template: 'coalesce({{self}}, {{arg0}})' },
    });
    expect(selectWhere(BinaryExpr.gt(operation, value(10)))).toBe(
      'SELECT "post"."id" AS "id" FROM "post" WHERE ((coalesce("post"."id", ("post"."id" + 1))) > 10)',
    );
  });
});
