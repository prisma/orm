import {
  type AnyExpression,
  BinaryExpr,
  ColumnRef,
  LiteralExpr,
  ProjectionItem,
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

describe('Postgres adapter arithmetic', () => {
  it.each([
    ['add', '+'],
    ['subtract', '-'],
    ['multiply', '*'],
    ['divide', '/'],
  ] as const)('renders %s as %s', (op, token) => {
    expect(selectValue(new BinaryExpr(op, id, value(2)))).toBe(
      `SELECT "post"."id" ${token} 2 AS "value" FROM "post"`,
    );
  });

  it('groups an inner operation on the left', () => {
    expect(
      selectValue(new BinaryExpr('multiply', new BinaryExpr('add', id, value(1)), value(2))),
    ).toBe('SELECT ("post"."id" + 1) * 2 AS "value" FROM "post"');
  });

  it('groups an inner operation on the right', () => {
    expect(
      selectValue(new BinaryExpr('subtract', id, new BinaryExpr('subtract', id, value(1)))),
    ).toBe('SELECT "post"."id" - ("post"."id" - 1) AS "value" FROM "post"');
  });

  it('groups an operation compared in a where', () => {
    const ast = SelectAst.from(TableSource.named('post'))
      .withProjection([ProjectionItem.of('id', id)])
      .withWhere(BinaryExpr.gt(new BinaryExpr('add', id, value(1)), value(10)));

    expect(adapter.lower(ast, { contract }).sql).toBe(
      'SELECT "post"."id" AS "id" FROM "post" WHERE ("post"."id" + 1) > 10',
    );
  });

  it('refuses an integer division, which Postgres has no operator for', () => {
    expect(() => selectValue(new BinaryExpr('integerDivide', id, value(2)))).toThrow(
      expect.objectContaining({ code: 'RUNTIME.AST_UNSUPPORTED' }),
    );
  });
});
