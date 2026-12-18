import { DatabaseSync } from 'node:sqlite';
import { type Contract, coreHash, profileHash } from '@internal/contract/types';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import { SqlStorage } from '@internal/sql-contract/types';
import { sqliteCreateNamespace } from '@internal/target-sqlite/types';
import { applicationDomainOf } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { createTestSqliteControlAdapter } from '../helpers/test-control-adapter';
import { familyInstance, frameworkComponents } from './fixtures/runner-fixtures';

function createMemoryDriver() {
  const db = new DatabaseSync(':memory:');
  return {
    db,
    familyId: 'sql' as const,
    targetId: 'sqlite' as const,
    async query<Row = Record<string, unknown>>(sql: string, params?: readonly unknown[]) {
      const rows = db.prepare(sql).all(...((params ?? []) as Array<string | number | null>));
      return { rows: rows as Row[] };
    },
    async close() {
      db.close();
    },
  };
}

const contractWithNamedConstraints: Contract<SqlStorage> = {
  target: 'sqlite',
  targetFamily: 'sql',
  profileHash: profileHash('sqlite-named-constraints'),
  storage: new SqlStorage({
    storageHash: coreHash('sqlite-named-constraints'),
    namespaces: {
      [UNBOUND_NAMESPACE_ID]: sqliteCreateNamespace({
        id: UNBOUND_NAMESPACE_ID,
        entries: {
          table: {
            author: {
              columns: {
                id: { dataType: 'sqlite/integer', codecId: 'sqlite/integer@1', nullable: false },
              },
              primaryKey: { columns: ['id'] },
              uniques: [],
              indexes: [],
              foreignKeys: [],
            },
            post: {
              columns: {
                id: { dataType: 'sqlite/integer', codecId: 'sqlite/integer@1', nullable: false },
                author_id: {
                  dataType: 'sqlite/integer',
                  codecId: 'sqlite/integer@1',
                  nullable: false,
                },
                slug: { dataType: 'sqlite/text', codecId: 'sqlite/text@1', nullable: false },
              },
              primaryKey: { columns: ['id'] },
              uniques: [{ columns: ['slug'], name: 'post_custom_slug_uq' }],
              indexes: [],
              foreignKeys: [
                {
                  source: {
                    namespaceId: UNBOUND_NAMESPACE_ID,
                    tableName: 'post',
                    columns: ['author_id'],
                  },
                  target: {
                    namespaceId: UNBOUND_NAMESPACE_ID,
                    tableName: 'author',
                    columns: ['id'],
                  },
                  name: 'post_custom_author_fk',
                },
              ],
            },
          },
        },
      }),
    },
  }),
  roots: {},
  domain: applicationDomainOf({ models: {} }),
  capabilities: {},
  extensions: {},
  meta: {},
};

const introspector = createTestSqliteControlAdapter();

describe('SQLite schema verification with contract-named constraints', () => {
  it('passes strict verification when the contract names foreign key and unique constraints', async () => {
    const driver = createMemoryDriver();
    try {
      driver.db.exec(`
        CREATE TABLE "author" ("id" INTEGER NOT NULL PRIMARY KEY);
        CREATE TABLE "post" (
          "id" INTEGER NOT NULL PRIMARY KEY,
          "author_id" INTEGER NOT NULL,
          "slug" TEXT NOT NULL,
          CONSTRAINT "post_custom_slug_uq" UNIQUE ("slug"),
          CONSTRAINT "post_custom_author_fk" FOREIGN KEY ("author_id") REFERENCES "author" ("id")
        );
      `);
      const schema = await introspector.introspect(driver);
      const result = familyInstance.verifySchema({
        contract: contractWithNamedConstraints,
        schema,
        strict: true,
        frameworkComponents,
      });
      expect(result.ok).toBe(true);
      expect(result.schema.issues).toEqual([]);
    } finally {
      await driver.close();
    }
  });
});
