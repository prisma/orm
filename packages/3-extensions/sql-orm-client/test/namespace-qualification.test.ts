import { createPostgresAdapter } from '@internal/adapter-postgres/adapter';
import type { Contract, ContractModelBase } from '@internal/contract/types';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import type { SqlStorage as SqlStorageType } from '@internal/sql-contract/types';
import { SqlStorage, type SqlStorageInput, StorageTable } from '@internal/sql-contract/types';
import type { TableSource } from '@internal/sql-relational-core/ast';
import { applicationDomainOf } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { PostgresSchema } from '../../../3-targets/postgres/1-target/src/core/postgres-schema';
import type { PostgresContract } from '../../../3-targets/postgres/2-adapter/src/core/types';
import { SqliteDatabase } from '../../../3-targets/sqlite/1-target/src/core/sqlite-unbound-database';
import type { CollectionTables } from '../src/collection-tables';
import { deleteAst, insertAst, returningProjection } from '../src/mutation-statements';
import { compileSelect } from '../src/query-plan';
import { deriveParamsFromAst } from '../src/query-plan-meta';
import { emptyTableState, tablesForTable } from './helpers';

const PUBLIC_NAMESPACE_ID = 'public';

const userModel = {
  fields: {
    id: { type: { kind: 'scalar', name: 'Int' } },
    email: { type: { kind: 'scalar', name: 'String' } },
  },
  storage: { namespaceId: PUBLIC_NAMESPACE_ID, table: 'users' },
} as unknown as ContractModelBase;

const usersTableInput = {
  columns: {
    id: { codecId: 'pg/int4@1', dataType: 'pg/int4', nullable: false },
    email: { codecId: 'pg/text@1', dataType: 'pg/text', nullable: false },
  },
  uniques: [],
  indexes: [],
  foreignKeys: [],
};

const publicPostgresContract = {
  target: 'postgres',
  targetFamily: 'sql',
  profileHash: 'test-profile',
  roots: {},
  requiredCapabilities: { db: { returning: true } },
  extensions: {},
  meta: {},
  storage: new SqlStorage({
    storageHash: 'test-core-public-orm',
    namespaces: {
      [PUBLIC_NAMESPACE_ID]: new PostgresSchema({
        id: PUBLIC_NAMESPACE_ID,
        entries: {
          table: { users: new StorageTable(usersTableInput) },
        },
      }),
    },
  } as unknown as SqlStorageInput<'test-core-public-orm'>),
  domain: applicationDomainOf({
    namespaceId: PUBLIC_NAMESPACE_ID,
    models: { User: userModel },
  }),
} as unknown as PostgresContract;

function insertUsers(users: CollectionTables) {
  return insertAst(
    publicPostgresContract,
    users.root,
    [{ id: 1, email: 'a@example.com' }],
    undefined,
  ).withReturning(returningProjection(publicPostgresContract, 'User', users.root, ['id', 'email']));
}

describe('ORM namespace qualification', () => {
  it('throws on an absent namespace rather than silently picking a present one', () => {
    const contract = {
      ...publicPostgresContract,
      domain: {
        namespaces: {
          public: { models: { User: userModel } },
          auth: {
            models: { User: { ...userModel, storage: { namespaceId: 'auth', table: 'users' } } },
          },
        },
      },
    } as Contract<SqlStorageType>;

    expect(() =>
      compileSelect(contract, 'User', emptyTableState(contract, 'users', 'missing')),
    ).toThrow(/namespace "missing" is not present/);
  });

  it('stamps public on TableSource for select, insert, and delete plans', () => {
    const selectPlan = compileSelect(
      publicPostgresContract,
      'User',
      emptyTableState(publicPostgresContract, 'users'),
    );
    expect((selectPlan.ast as { from: TableSource }).from.namespaceId).toBe('public');

    const users = tablesForTable(publicPostgresContract, 'users', 'public');
    const insert = insertUsers(users);
    expect(insert.table.namespaceId).toBe('public');

    expect(deleteAst(publicPostgresContract, users, undefined).table.namespaceId).toBe('public');
  });

  it('renders schema-qualified SQL for Postgres via the adapter lower path', () => {
    const adapter = createPostgresAdapter();
    const selectPlan = compileSelect(publicPostgresContract, 'User', {
      ...emptyTableState(publicPostgresContract, 'users'),
      selectedFields: ['id', 'email'],
    });
    const selectSql = adapter.lower(selectPlan.ast, {
      contract: publicPostgresContract,
      params: selectPlan.params,
    }).sql;
    expect(selectSql).toContain('FROM "public"."users"');

    const insert = insertUsers(tablesForTable(publicPostgresContract, 'users', 'public'));
    const insertSql = adapter.lower(insert, {
      contract: publicPostgresContract,
      params: deriveParamsFromAst(insert).params,
    }).sql;
    expect(insertSql).toContain('INSERT INTO "public"."users"');
  });

  it('stamps the unbound namespace coordinate for SQLite contracts', () => {
    const sqliteContract = {
      target: 'sqlite',
      targetFamily: 'sql',
      profileHash: 'test-profile',
      roots: {},
      requiredCapabilities: {},
      extensions: {},
      meta: {},
      storage: new SqlStorage({
        storageHash: 'test-core-sqlite-orm',
        namespaces: {
          [UNBOUND_NAMESPACE_ID]: new SqliteDatabase({
            id: UNBOUND_NAMESPACE_ID,
            entries: {
              table: {
                users: new StorageTable({
                  columns: {
                    id: {
                      codecId: 'sqlite/integer@1',
                      dataType: 'sqlite/integer',
                      nullable: false,
                    },
                    email: { codecId: 'sqlite/text@1', dataType: 'sqlite/text', nullable: false },
                  },
                  uniques: [],
                  indexes: [],
                  foreignKeys: [],
                }),
              },
            },
          }),
        },
      } as unknown as SqlStorageInput<'test-core-sqlite-orm'>),
      domain: applicationDomainOf({
        namespaceId: UNBOUND_NAMESPACE_ID,
        models: { User: userModel },
      }),
    } as unknown as Contract<SqlStorageType>;

    const selectPlan = compileSelect(sqliteContract, 'User', {
      ...emptyTableState(sqliteContract, 'users', UNBOUND_NAMESPACE_ID),
      selectedFields: ['id'],
    });
    expect((selectPlan.ast as { from: TableSource }).from.namespaceId).toBe(UNBOUND_NAMESPACE_ID);
  });
});
