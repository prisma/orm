import {
  ColumnRef,
  InsertAst,
  ProjectionItem,
  SelectAst,
  TableSource,
} from '@internal/sql-relational-core/ast';
import { sharedColumns } from '@internal/sql-relational-core/family-wiring';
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
    namespaces: { unbound: { id: 'unbound', entries: { table: {} } } },
  },
  domain: applicationDomainOf({ models: {} }),
}) as PostgresContract;

const post = TableSource.named('post');
const items = [
  ProjectionItem.of('id', ColumnRef.of('post', 'id')),
  ProjectionItem.of('writtenBy', ColumnRef.of('post', 'author')),
];
const statements = {
  read: (columns: readonly ProjectionItem[]) => SelectAst.from(post).withProjection(columns),
  write: (columns: readonly ProjectionItem[]) => InsertAst.into(post).withReturning(columns),
};
const textOf = (ast: SelectAst | InsertAst) =>
  createPostgresAdapter().lower(ast, { contract, params: [] }).sql;

/** What the relational core's list holds, found by the key that this package looks it up by. */
const madeFrom = (columns: object) =>
  Reflect.get(columns, Symbol.for('@prisma/made-from-columns')) as Map<string, string>;

describe('the text of columns that queries share', () => {
  it('is the same as that of any other list, in a read and in what a write returns', () => {
    const shared = sharedColumns(items);

    for (const statement of [statements.read, statements.write, statements.read]) {
      expect(textOf(statement(shared))).toBe(textOf(statement(items)));
    }
    expect(textOf(statements.read(shared))).toContain('"post"."author" AS "writtenBy"');
  });

  it('is made once for reads and once for writes, and kept with the list', () => {
    const shared = sharedColumns(items);
    textOf(statements.read(shared));
    textOf(statements.write(shared));
    const made = madeFrom(shared);
    expect([...made.keys()]).toEqual(['postgres select', 'postgres returning']);

    made.set('postgres select', '"kept"');
    expect(textOf(statements.read(shared))).toBe('SELECT "kept" FROM "post"');
  });
});
