import {
  type AnyExpression,
  BinaryExpr,
  ColumnRef,
  LiteralExpr,
  OperationExpr,
  ParamRef,
  ProjectionItem,
  RawExpr,
  SelectAst,
  TableSource,
} from '@internal/sql-relational-core/ast';
import { applicationDomainOf } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { TestSqlContractSerializer as SqlContractSerializer } from '../../../../2-sql-family/9-family/test/test-sql-contract-serializer';
import { createPostgresAdapter } from '../src/core/adapter';
import type { PostgresContract } from '../src/core/types';

const contract = new SqlContractSerializer().deserializeContract({
  formatVersion: 1,
  target: 'postgres',
  targetFamily: 'sql',
  profileHash: 'test-profile',
  roots: {},
  requiredCapabilities: [],
  extensions: {},
  meta: {},
  storage: {
    storageHash: 'test-core',
    namespaces: {
      __unbound__: {
        id: '__unbound__',
        entries: {
          table: {
            post: {
              columns: { id: { codecId: 'pg/int4@1', dataType: 'pg/int4', nullable: false } },
              uniques: [],
              indexes: [],
              foreignKeys: [],
            },
          },
        },
      },
    },
  },
  domain: applicationDomainOf({ models: {} }),
}) as PostgresContract;

const id = ColumnRef.of('post', 'id');
const value = (n: number) => LiteralExpr.of(n);
const adapter = createPostgresAdapter();

function selectValue(expr: AnyExpression): string {
  const ast = SelectAst.from(TableSource.named('post')).withProjection([
    ProjectionItem.of('value', expr),
  ]);
  return adapter.lower(ast, { contract }).sql;
}

const add1 = () => new BinaryExpr('add', id, value(1));

function operation(template: string, self: AnyExpression, args: ReadonlyArray<AnyExpression>) {
  return new OperationExpr({
    method: 'op',
    self,
    args,
    returns: { codecId: 'pg/int4@1', nullable: false },
    lowering: { targetFamily: 'sql', template },
  });
}

function raw(parts: ReadonlyArray<string | AnyExpression>) {
  return new RawExpr({ parts, returns: { codecId: 'pg/int4@1', nullable: false } });
}

describe('Postgres adapter arithmetic', () => {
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

  it('keeps the grouping of an inner operation on the left', () => {
    expect(selectValue(new BinaryExpr('multiply', add1(), value(2)))).toBe(
      'SELECT (("post"."id" + 1) * 2) AS "value" FROM "post"',
    );
  });

  it('keeps the grouping of an inner operation on the right', () => {
    expect(
      selectValue(new BinaryExpr('subtract', id, new BinaryExpr('subtract', id, value(1)))),
    ).toBe('SELECT ("post"."id" - ("post"."id" - 1)) AS "value" FROM "post"');
  });

  it('compares an operation without a second pair of parentheses', () => {
    const ast = SelectAst.from(TableSource.named('post'))
      .withProjection([ProjectionItem.of('id', id)])
      .withWhere(BinaryExpr.gt(add1(), value(10)));

    expect(adapter.lower(ast, { contract }).sql).toBe(
      'SELECT "post"."id" AS "id" FROM "post" WHERE ("post"."id" + 1) > 10',
    );
  });

  it('keeps the grouping of an operation placed in raw SQL', () => {
    expect(selectValue(raw([add1(), ' * 2']))).toBe(
      'SELECT ("post"."id" + 1) * 2 AS "value" FROM "post"',
    );
  });

  it('keeps the grouping of an operation placed in a template as self or as an argument', () => {
    expect(selectValue(operation('{{self}} * 2', add1(), []))).toBe(
      'SELECT ("post"."id" + 1) * 2 AS "value" FROM "post"',
    );
    expect(selectValue(operation('{{self}} * {{arg0}}', id, [add1()]))).toBe(
      'SELECT "post"."id" * ("post"."id" + 1) AS "value" FROM "post"',
    );
  });

  it('groups a template operation as either operand', () => {
    const quotient = () => operation('{{self}} / {{arg0}}', id, [value(3)]);

    expect(selectValue(new BinaryExpr('divide', id, quotient()))).toBe(
      'SELECT ("post"."id" / ("post"."id" / 3)) AS "value" FROM "post"',
    );
    expect(selectValue(new BinaryExpr('divide', quotient(), id))).toBe(
      'SELECT (("post"."id" / 3) / "post"."id") AS "value" FROM "post"',
    );
  });

  it('groups raw SQL as either operand', () => {
    expect(selectValue(new BinaryExpr('multiply', id, raw(['1 + 1'])))).toBe(
      'SELECT ("post"."id" * (1 + 1)) AS "value" FROM "post"',
    );
    expect(selectValue(new BinaryExpr('multiply', raw(['1 + 1']), id))).toBe(
      'SELECT ((1 + 1) * "post"."id") AS "value" FROM "post"',
    );
  });

  it('writes a parameter operand with its cast, so an expression of parameters alone has a type', () => {
    const param = (n: number) => ParamRef.of(n, { codec: { codecId: 'pg/int4@1' } });
    expect(selectValue(new BinaryExpr('add', param(1), param(2)))).toBe(
      'SELECT ($1::int4 + $2::int4) AS "value" FROM "post"',
    );
    expect(selectValue(new BinaryExpr('multiply', id, param(2)))).toBe(
      'SELECT ("post"."id" * $1::int4) AS "value" FROM "post"',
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
