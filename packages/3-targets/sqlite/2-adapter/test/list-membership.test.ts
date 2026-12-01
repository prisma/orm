import {
  BinaryExpr,
  ColumnRef,
  PreparedParamRef,
  ProjectionItem,
  SelectAst,
  TableSource,
} from '@internal/sql-relational-core/ast';
import { applicationDomainOf } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { TestSqlContractSerializer as SqlContractSerializer } from '../../../../2-sql-family/9-family/test/test-sql-contract-serializer';
import { createSqliteAdapter } from '../src/core/adapter';
import type { SqliteContract } from '../src/core/types';

const contract = new SqlContractSerializer().deserializeContract({
  formatVersion: 1,
  target: 'sqlite',
  targetFamily: 'sql',
  profileHash: 'test-profile',
  roots: {},
  requiredCapabilities: {},
  extensions: {},
  meta: {},
  storage: {
    storageHash: 'test-core',
    namespaces: {
      __unbound__: {
        id: '__unbound__',
        entries: {
          table: {
            job: {
              columns: {
                id: { codecId: 'sqlite/integer@1', dataType: 'sqlite/integer', nullable: false },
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
}) as SqliteContract;

describe('SQLite adapter membership in a list expression', () => {
  const adapter = createSqliteAdapter();
  const id = ColumnRef.of('job', 'id');
  const ids = PreparedParamRef.of('ids', { codecId: 'sqlite/integer@1', many: true });

  it.each([
    ['in', BinaryExpr.in(id, ids)],
    ['notIn', BinaryExpr.notIn(id, ids)],
  ])('refuses %s, since SQLite has no arrays', (_op, where) => {
    const ast = SelectAst.from(TableSource.named('job'))
      .withProjection([ProjectionItem.of('id', id)])
      .withWhere(where);

    expect(() => adapter.lower(ast, { contract })).toThrow(
      expect.objectContaining({
        code: 'RUNTIME.AST_UNSUPPORTED',
        meta: { target: 'sqlite', feature: 'membership-in-list-expression' },
      }),
    );
  });
});
