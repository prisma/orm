import { createDataTypeLookup } from '@internal/framework-components/codec';
import {
  AndExpr,
  type AnyExpression,
  BinaryExpr,
  ColumnRef,
  ExistsExpr,
  InsertAst,
  ListExpression,
  NullCheckExpr,
  OperationExpr,
  OrExpr,
  ParamRef,
  PreparedParamRef,
  ProjectionItem,
  RawExpr,
  SelectAst,
  SubqueryExpr,
  TableSource,
} from '@internal/sql-relational-core/ast';
import { postgresCodecDescriptorRegistry } from '@internal/target-postgres/codecs';
import { postgresDataTypes } from '@internal/target-postgres/data-types';
import { applicationDomainOf } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { TestSqlContractSerializer as SqlContractSerializer } from '../../../../2-sql-family/9-family/test/test-sql-contract-serializer';
import { renderLoweredSql } from '../src/core/sql-renderer';
import type { PostgresContract } from '../src/core/types';

const dataTypes = createDataTypeLookup(postgresDataTypes);

const contract = new SqlContractSerializer().deserializeContract({
  formatVersion: 1,
  target: 'postgres',
  targetFamily: 'sql',
  profileHash: 'sha256:list-membership-test',
  roots: {},
  requiredCapabilities: [],
  extensions: {},
  meta: {},
  storage: {
    storageHash: 'sha256:list-membership',
    namespaces: {
      __unbound__: {
        id: '__unbound__',
        entries: {
          table: {
            item: {
              columns: {
                id: { codecId: 'pg/int8@1', dataType: 'pg/int8', nullable: false },
                code: {
                  codecId: 'pg/char@1',
                  dataType: 'pg/char',
                  nullable: false,
                  typeParams: { length: 3 },
                },
                codes: {
                  codecId: 'pg/char@1',
                  dataType: 'pg/char',
                  nullable: false,
                  typeParams: { length: 3 },
                  many: { elementNullable: false },
                },
                tags: {
                  codecId: 'pg/text@1',
                  dataType: 'pg/text',
                  nullable: false,
                  many: { elementNullable: false },
                },
              },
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

const render = (ast: SelectAst | InsertAst) =>
  renderLoweredSql(ast, contract, postgresCodecDescriptorRegistry, dataTypes).sql;

const list = (codecId: string, typeParams?: { length: number }) =>
  PreparedParamRef.of('values', {
    codecId,
    ...(typeParams === undefined ? {} : { typeParams }),
    many: true,
  });

const selectWhere = (where: AnyExpression) =>
  SelectAst.from(TableSource.named('item'))
    .withProjection([ProjectionItem.of('id', ColumnRef.of('item', 'id'))])
    .withWhere(where);

const id = ColumnRef.of('item', 'id');

describe('in and notIn with a list expression', () => {
  it('renders in as = ANY and notIn as <> ALL', () => {
    expect([
      render(selectWhere(BinaryExpr.in(id, list('pg/int8@1')))),
      render(selectWhere(BinaryExpr.notIn(id, list('pg/int8@1')))),
    ]).toEqual([
      'SELECT "item"."id" AS "id" FROM "item" WHERE ("item"."id" = ANY($1::int8[]))',
      'SELECT "item"."id" AS "id" FROM "item" WHERE ("item"."id" <> ALL($1::int8[]))',
    ]);
  });

  it('renders a list column as the right operand', () => {
    const ast = selectWhere(
      BinaryExpr.in(ColumnRef.of('item', 'code'), ColumnRef.of('item', 'codes')),
    );

    expect(render(ast)).toBe(
      'SELECT "item"."id" AS "id" FROM "item" WHERE ("item"."code" = ANY("item"."codes"))',
    );
  });

  it('wraps an operation on the left in parentheses', () => {
    const lower = new OperationExpr({
      method: 'lower',
      self: ColumnRef.of('item', 'code'),
      args: [],
      returns: { codecId: 'pg/text@1', nullable: false },
      lowering: { targetFamily: 'sql', template: 'lower({{self}})' },
    });

    expect(render(selectWhere(BinaryExpr.in(lower, list('pg/text@1'))))).toBe(
      'SELECT "item"."id" AS "id" FROM "item" WHERE ((lower("item"."code")) = ANY($1::text[]))',
    );
  });

  it('groups a left operand that is not atomic, in the list form and the fixed list form', () => {
    const notExists = ExistsExpr.notExists(
      SelectAst.from(TableSource.named('item')).withProjection([ProjectionItem.of('id', id)]),
    );
    const flag = (value: boolean) => ParamRef.of(value, { codec: { codecId: 'pg/bool@1' } });

    expect([
      render(selectWhere(BinaryExpr.in(notExists, list('pg/bool@1')))),
      render(selectWhere(BinaryExpr.in(notExists, ListExpression.of([flag(true)])))),
    ]).toEqual([
      'SELECT "item"."id" AS "id" FROM "item" WHERE ((NOT EXISTS (SELECT "item"."id" AS "id" FROM "item")) = ANY($1::bool[]))',
      'SELECT "item"."id" AS "id" FROM "item" WHERE ((NOT EXISTS (SELECT "item"."id" AS "id" FROM "item")) IN ($1))',
    ]);
  });

  it('groups a right operand that is not atomic', () => {
    const flag = ColumnRef.of('item', 'flag');

    expect(render(selectWhere(BinaryExpr.eq(flag, NullCheckExpr.isNull(id))))).toBe(
      'SELECT "item"."id" AS "id" FROM "item" WHERE ("item"."flag" = ("item"."id" IS NULL))',
    );
  });

  it('leaves an operation or raw SQL on the right as written', () => {
    const lower = new OperationExpr({
      method: 'lower',
      self: ColumnRef.of('item', 'code'),
      args: [],
      returns: { codecId: 'pg/text@1', nullable: false },
      lowering: { targetFamily: 'sql', template: 'lower({{self}})' },
    });
    const schema = new RawExpr({
      parts: ['current_schema()'],
      returns: { codecId: 'pg/text@1', nullable: false },
    });

    expect([
      render(selectWhere(BinaryExpr.eq(ColumnRef.of('item', 'code'), lower))),
      render(selectWhere(BinaryExpr.eq(ColumnRef.of('item', 'code'), schema))),
    ]).toEqual([
      'SELECT "item"."id" AS "id" FROM "item" WHERE ("item"."code" = (lower("item"."code")))',
      'SELECT "item"."id" AS "id" FROM "item" WHERE ("item"."code" = (current_schema()))',
    ]);
  });

  it('adds no second pair of parentheses around AND and OR operands', () => {
    const one = BinaryExpr.eq(id, ParamRef.of(1n, { codec: { codecId: 'pg/int8@1' } }));
    const two = BinaryExpr.eq(id, ParamRef.of(2n, { codec: { codecId: 'pg/int8@1' } }));
    const flag = ColumnRef.of('item', 'flag');

    expect([
      render(selectWhere(BinaryExpr.eq(flag, AndExpr.of([one, two])))),
      render(selectWhere(BinaryExpr.eq(OrExpr.of([one, two]), flag))),
    ]).toEqual([
      'SELECT "item"."id" AS "id" FROM "item" WHERE ("item"."flag" = (("item"."id" = $1) AND ("item"."id" = $2)))',
      'SELECT "item"."id" AS "id" FROM "item" WHERE ((("item"."id" = $1) OR ("item"."id" = $2)) = "item"."flag")',
    ]);
  });

  it('keeps the fixed list and subquery forms', () => {
    const fixed = selectWhere(
      BinaryExpr.in(id, ListExpression.of([ParamRef.of(1n, { codec: { codecId: 'pg/int8@1' } })])),
    );

    const subquery = selectWhere(
      BinaryExpr.in(
        id,
        SubqueryExpr.of(
          SelectAst.from(TableSource.named('item')).withProjection([ProjectionItem.of('id', id)]),
        ),
      ),
    );

    expect([render(fixed), render(subquery)]).toEqual([
      'SELECT "item"."id" AS "id" FROM "item" WHERE ("item"."id" IN ($1))',
      'SELECT "item"."id" AS "id" FROM "item" WHERE ("item"."id" IN (SELECT "item"."id" AS "id" FROM "item"))',
    ]);
  });

  it('refuses a row value on the left with RUNTIME.AST_UNSUPPORTED', () => {
    const row = ListExpression.of([id, ColumnRef.of('item', 'code')]);

    expect(() => render(selectWhere(BinaryExpr.in(row, list('pg/int8@1'))))).toThrow(
      expect.objectContaining({ code: 'RUNTIME.AST_UNSUPPORTED' }),
    );
  });
});

describe('a cast of a char or bit parameter names its type without a length', () => {
  it('casts a projected char parameter to bpchar and a bit parameter to varbit', () => {
    const projected = (codecId: string) =>
      SelectAst.from(TableSource.named('item')).withProjection([
        ProjectionItem.of(
          'value',
          PreparedParamRef.of('value', { codecId, typeParams: { length: 3 } }),
        ),
      ]);

    expect([render(projected('pg/char@1')), render(projected('pg/bit@1'))]).toEqual([
      'SELECT $1::bpchar AS "value" FROM "item"',
      'SELECT $1::varbit AS "value" FROM "item"',
    ]);
  });

  it('casts a char list to bpchar[] and a bit list to varbit[]', () => {
    expect([
      render(
        selectWhere(BinaryExpr.in(ColumnRef.of('item', 'code'), list('pg/char@1', { length: 3 }))),
      ),
      render(
        selectWhere(BinaryExpr.in(ColumnRef.of('item', 'code'), list('pg/bit@1', { length: 3 }))),
      ),
    ]).toEqual([
      'SELECT "item"."id" AS "id" FROM "item" WHERE ("item"."code" = ANY($1::bpchar[]))',
      'SELECT "item"."id" AS "id" FROM "item" WHERE ("item"."code" = ANY($1::varbit[]))',
    ]);
  });

  it('casts a char list written to a list column to bpchar[]', () => {
    const ast = InsertAst.into(TableSource.named('item')).withRows([
      {
        codes: ParamRef.of(['abc', 'de'], {
          name: 'codes',
          codec: { codecId: 'pg/char@1', typeParams: { length: 3 }, many: true },
        }),
      },
    ]);

    expect(render(ast)).toBe('INSERT INTO "item" ("codes") VALUES ($1::bpchar[])');
  });

  it('casts a native enum list to its type name followed by []', () => {
    const statuses = PreparedParamRef.of('statuses', {
      codecId: 'pg/enum@1',
      typeParams: { typeName: 'user_role' },
      many: true,
    });

    expect(render(selectWhere(BinaryExpr.in(ColumnRef.of('item', 'code'), statuses)))).toBe(
      'SELECT "item"."id" AS "id" FROM "item" WHERE ("item"."code" = ANY($1::"user_role"[]))',
    );
  });

  it('keeps the read-as cast of a money list', () => {
    expect(render(selectWhere(BinaryExpr.in(id, list('pg/money@1'))))).toBe(
      'SELECT "item"."id" AS "id" FROM "item" WHERE ("item"."id" = ANY($1::numeric[]::money[]))',
    );
  });

  it('keeps a scalar char parameter uncast', () => {
    const ast = selectWhere(
      BinaryExpr.eq(
        ColumnRef.of('item', 'code'),
        ParamRef.of('abc', { codec: { codecId: 'pg/char@1', typeParams: { length: 3 } } }),
      ),
    );

    expect(render(ast)).toBe('SELECT "item"."id" AS "id" FROM "item" WHERE ("item"."code" = $1)');
  });
});
