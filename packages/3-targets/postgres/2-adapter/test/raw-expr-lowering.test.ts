import { createDataTypeLookup } from '@internal/framework-components/codec';
import {
  AndExpr,
  BinaryExpr,
  ColumnRef,
  LiteralExpr,
  NullCheckExpr,
  ParamRef,
  ProjectionItem,
  RawExpr,
  SelectAst,
  TableSource,
} from '@internal/sql-relational-core/ast';
import { postgresDataTypes } from '@internal/target-postgres/data-types';
import { postgresCodecDescriptorRegistry } from '@internal/target-postgres/test';
import { applicationDomainOf } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { TestSqlContractSerializer as SqlContractSerializer } from '../../../../2-sql-family/9-family/test/test-sql-contract-serializer';
import { renderLoweredSql } from '../src/core/sql-renderer';
import type { PostgresContract } from '../src/core/types';

const postgresDataTypeLookup = createDataTypeLookup(postgresDataTypes);

const contract = new SqlContractSerializer().deserializeContract({
  formatVersion: 1,
  target: 'postgres',
  targetFamily: 'sql',
  profileHash: 'raw-expr-test',
  roots: {},
  requiredCapabilities: [],
  extensions: {},
  meta: {},
  storage: {
    storageHash: 'raw-expr-core',
    namespaces: {
      unbound: {
        id: 'unbound',
        entries: {
          table: {
            user: {
              columns: {
                id: { codecId: 'pg/int4@1', dataType: 'pg/int4', nullable: false },
                email: { codecId: 'pg/text@1', dataType: 'pg/text', nullable: false },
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

function selectWithWhere(whereExpr: import('@internal/sql-relational-core/ast').AnyExpression) {
  return SelectAst.from(TableSource.named('user'))
    .withProjection([ProjectionItem.of('id', ColumnRef.of('user', 'id'))])
    .withWhere(whereExpr);
}

describe('RawExpr postgres lowering', () => {
  it('lowers a zero-interpolation RawExpr to a verbatim SQL fragment', () => {
    const rawExpr = new RawExpr({
      parts: ['now()'],
      returns: { codecId: 'test/never-resolved@1', nullable: false },
    });

    const ast = selectWithWhere(rawExpr);
    const lowered = renderLoweredSql(
      ast,
      contract,
      postgresCodecDescriptorRegistry,
      postgresDataTypeLookup,
    );

    expect(lowered.sql).toContain('now()');
    expect(lowered.params).toHaveLength(0);
  });

  it('lowers a RawExpr with a string part and a ParamRef expression part using positional $N placeholders', () => {
    const paramRef = ParamRef.of(42, { name: 'score', codec: { codecId: 'pg/int4@1' } });
    const rawExpr = new RawExpr({
      parts: ['score > ', paramRef],
      returns: { codecId: 'pg/bool@1', nullable: false },
    });

    const ast = selectWithWhere(rawExpr);
    const lowered = renderLoweredSql(
      ast,
      contract,
      postgresCodecDescriptorRegistry,
      postgresDataTypeLookup,
    );

    expect(lowered.sql).toContain('score > $1');
    expect(lowered.params).toHaveLength(1);
    expect(lowered.params[0]).toEqual({ kind: 'literal', value: 42 });
  });

  it('lowers multiple ParamRef elements with sequential positional indices', () => {
    const ref1 = ParamRef.of(1, { name: 'minId', codec: { codecId: 'pg/int4@1' } });
    const ref2 = ParamRef.of(100, { name: 'maxId', codec: { codecId: 'pg/int4@1' } });
    const rawExpr = new RawExpr({
      parts: ['id BETWEEN ', ref1, ' AND ', ref2],
      returns: { codecId: 'pg/bool@1', nullable: false },
    });

    const ast = selectWithWhere(rawExpr);
    const lowered = renderLoweredSql(
      ast,
      contract,
      postgresCodecDescriptorRegistry,
      postgresDataTypeLookup,
    );

    expect(lowered.sql).toContain('id BETWEEN $1 AND $2');
    expect(lowered.params).toHaveLength(2);
    expect(lowered.params[0]).toEqual({ kind: 'literal', value: 1 });
    expect(lowered.params[1]).toEqual({ kind: 'literal', value: 100 });
  });

  it('lowers back-to-back interpolations with empty string parts as no-ops', () => {
    const ref1 = ParamRef.of(1, { name: 'a', codec: { codecId: 'pg/int4@1' } });
    const ref2 = ParamRef.of(2, { name: 'b', codec: { codecId: 'pg/int4@1' } });
    const rawExpr = new RawExpr({
      parts: ['', ref1, '', ref2, ''],
      returns: { codecId: 'pg/bool@1', nullable: false },
    });

    const ast = selectWithWhere(rawExpr);
    const lowered = renderLoweredSql(
      ast,
      contract,
      postgresCodecDescriptorRegistry,
      postgresDataTypeLookup,
    );

    expect(lowered.sql).toContain('$1$2');
    expect(lowered.params).toHaveLength(2);
  });

  it('lowers a RawExpr with a nested expression (column ref) as a part', () => {
    const columnRef = ColumnRef.of('user', 'id');
    const rawExpr = new RawExpr({
      parts: ['LENGTH(', columnRef, ') > 0'],
      returns: { codecId: 'pg/bool@1', nullable: false },
    });

    const ast = selectWithWhere(rawExpr);
    const lowered = renderLoweredSql(
      ast,
      contract,
      postgresCodecDescriptorRegistry,
      postgresDataTypeLookup,
    );

    expect(lowered.sql).toContain('LENGTH("user"."id") > 0');
  });

  it('lowers a RawExpr with a LiteralExpr element as a part', () => {
    const litExpr = LiteralExpr.of('active');
    const rawExpr = new RawExpr({
      parts: ['status = ', litExpr],
      returns: { codecId: 'pg/bool@1', nullable: false },
    });

    const ast = selectWithWhere(rawExpr);
    const lowered = renderLoweredSql(
      ast,
      contract,
      postgresCodecDescriptorRegistry,
      postgresDataTypeLookup,
    );

    expect(lowered.sql).toContain("status = 'active'");
    expect(lowered.params).toHaveLength(0);
  });

  const either = new RawExpr({
    parts: ['email IS NULL OR id > 1'],
    returns: { codecId: 'pg/bool@1', nullable: false },
  });

  it.each([
    [
      'AND',
      AndExpr.of([BinaryExpr.eq(ColumnRef.of('user', 'id'), LiteralExpr.of(1)), either]),
      '("user"."id" = 1 AND (email IS NULL OR id > 1))',
    ],
    [
      'a comparison',
      BinaryExpr.eq(either, LiteralExpr.of(false)),
      '(email IS NULL OR id > 1) = false',
    ],
    ['a null check', NullCheckExpr.isNull(either), '(email IS NULL OR id > 1) IS NULL'],
  ])('groups a RawExpr that holds an OR inside %s', (_name, where, expected) => {
    const lowered = renderLoweredSql(
      selectWithWhere(where),
      contract,
      postgresCodecDescriptorRegistry,
      postgresDataTypeLookup,
    );

    expect(lowered.sql).toBe(`SELECT "user"."id" AS "id" FROM "user" WHERE ${expected}`);
  });
});
