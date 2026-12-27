import { coreHash, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { SqlStorage, type StorageTable } from '@internal/sql-contract/types';
import { ColumnRef } from '@internal/sql-relational-core/ast';
import { codecOf } from '@internal/sql-relational-core/expression';
import { ExpressionImpl } from '@internal/sql-relational-core/family-wiring';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../../../1-core/contract/test/test-support';
import { tableToScope } from '../../src/runtime/builder-base';
import { createFieldProxy } from '../../src/runtime/field-proxy';
import { joinedScope, usersScope } from './test-helpers';

describe('createFieldProxy', () => {
  it('top-level field access for a namespaced column produces a qualified ColumnRef', () => {
    const proxy = createFieldProxy(usersScope);
    const idExpr = proxy.id;

    expect(idExpr).toBeInstanceOf(ExpressionImpl);
    const ref = idExpr.buildAst() as ColumnRef;
    expect(ref).toBeInstanceOf(ColumnRef);
    expect(ref.table).toBe('users');
    expect(ref.column).toBe('id');
    expect((idExpr as ExpressionImpl).returnType).toEqual({
      codecId: 'pg/int4@1',
      nullable: false,
      codec: { codecId: 'pg/int4@1' },
    });
  });

  it('namespaced field access produces ColumnRef', () => {
    const proxy = createFieldProxy(usersScope);
    const emailExpr = proxy.users.email;

    expect(emailExpr).toBeInstanceOf(ExpressionImpl);
    const col = emailExpr.buildAst() as ColumnRef;
    expect(col).toBeInstanceOf(ColumnRef);
    expect(col.table).toBe('users');
    expect(col.column).toBe('email');
  });

  it('handles joined scope with namespaced access', () => {
    const proxy = createFieldProxy(joinedScope);
    const usersCol = proxy.users.id.buildAst() as ColumnRef;
    const postsCol = proxy.posts.id.buildAst() as ColumnRef;

    expect(usersCol.table).toBe('users');
    expect(usersCol.column).toBe('id');
    expect(postsCol.table).toBe('posts');
    expect(postsCol.column).toBe('id');
  });

  it('refuses an unknown field, naming it and the tables in scope', () => {
    const proxy = createFieldProxy(joinedScope) as Record<string, unknown>;
    expect(() => proxy['nonexistent']).toThrow(
      expect.objectContaining({
        code: 'ORM.COLUMN_UNKNOWN',
        message: 'Column "nonexistent" not found in scope (tables: users, posts)',
        meta: { column: 'nonexistent' },
      }),
    );
  });

  it('refuses an unknown column of a joined table, naming the table', () => {
    const proxy = createFieldProxy(joinedScope);
    expect(() => (proxy.posts as Record<string, unknown>)['missing']).toThrow(
      expect.objectContaining({
        code: 'ORM.COLUMN_UNKNOWN',
        message: 'Column "missing" not found in table "posts"',
        meta: { column: 'missing' },
      }),
    );
  });

  it('refuses a column several joined tables have, naming them', () => {
    const proxy = createFieldProxy(joinedScope) as Record<string, unknown>;
    expect(() => proxy['id']).toThrow(
      expect.objectContaining({
        code: 'ORM.COLUMN_AMBIGUOUS',
        message: 'Column "id" is in more than one joined table (users, posts)',
        nextActions: [
          {
            kind: 'user-choice',
            label: 'Name the table the column comes from: f.users.id or f.posts.id',
          },
        ],
        meta: { column: 'id', candidates: ['users', 'posts'] },
      }),
    );
  });

  it('writes the advice for a table or column that is not an identifier as an index', () => {
    const text = { codecId: 'pg/text@1', nullable: false } as const;
    const scope = {
      topLevel: {},
      namespaces: {
        'user-profiles': { 'display name': text },
        users: { 'display name': text },
      },
    };
    const proxy = createFieldProxy(scope) as Record<string, unknown>;
    expect(() => proxy['display name']).toThrow(
      expect.objectContaining({
        code: 'ORM.COLUMN_AMBIGUOUS',
        nextActions: [
          {
            kind: 'user-choice',
            label:
              "Name the table the column comes from: f['user-profiles']['display name'] or f.users['display name']",
          },
        ],
      }),
    );
  });

  it('escapes line terminators in a suggested table name, so the suggestion is valid JavaScript', () => {
    const text = { codecId: 'pg/text@1', nullable: false } as const;
    const scope = {
      topLevel: {},
      namespaces: {
        'user\nprofiles': { id: text },
        users: { id: text },
      },
    };
    const proxy = createFieldProxy(scope) as Record<string, unknown>;
    expect(() => proxy['id']).toThrow(
      expect.objectContaining({
        nextActions: [
          {
            kind: 'user-choice',
            label:
              "Name the table the column comes from: f['user\\u000aprofiles'].id or f.users.id",
          },
        ],
      }),
    );
  });

  it('answers undefined to the names await, serialization and test matchers look up', () => {
    const proxies = [
      createFieldProxy(usersScope) as Record<PropertyKey, unknown>,
      createFieldProxy(usersScope).users as Record<PropertyKey, unknown>,
    ];
    const names: PropertyKey[] = [
      'then',
      'toJSON',
      'asymmetricMatch',
      '$$typeof',
      'nodeType',
      '@@__IMMUTABLE_ITERABLE__@@',
      '@@__IMMUTABLE_RECORD__@@',
      '_isMockFunction',
      'constructor',
      Symbol.iterator,
      Symbol.toPrimitive,
    ];
    for (const proxy of proxies) {
      for (const name of names) expect(proxy[name]).toBeUndefined();
    }
  });

  it('can be written to a snapshot', () => {
    expect(createFieldProxy(usersScope)).toMatchInlineSnapshot('{}');
    expect(createFieldProxy(usersScope).users).toMatchInlineSnapshot('{}');
  });

  it('can be awaited', async () => {
    const proxy = createFieldProxy(usersScope);
    await expect(Promise.resolve(proxy)).resolves.toBe(proxy);
  });

  it('attaches codec metadata for top-level fields with a codec', () => {
    const proxy = createFieldProxy(usersScope);
    const idExpr = proxy.id as ExpressionImpl;

    expect(codecOf(idExpr)).toEqual(usersScope.topLevel.id.codec);
    expect(idExpr).not.toHaveProperty('codec');
  });

  it('tableToScope resolves codec by storage table name when alias differs', () => {
    const table: StorageTable = {
      columns: {
        embedding: {
          many: false,
          codecId: 'pgvector/vector@1',
          dataType: 'pgvector/vector',
          nullable: false,
          typeParams: { length: 1536 },
        },
      },
      primaryKey: { columns: ['embedding'] },
      uniques: [],
      indexes: [],
      foreignKeys: [],
    };
    const storage = new SqlStorage({
      storageHash: coreHash('h'),
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: createTestSqlNamespace({
          id: UNBOUND_NAMESPACE_ID,
          entries: {
            table: { Post: table },
          },
        }),
      },
    });
    const scope = tableToScope('post_alias', table, {
      storage,
      namespaceId: UNBOUND_NAMESPACE_ID,
      tableName: 'Post',
    });
    const proxy = createFieldProxy(scope);
    for (const expression of [proxy['embedding'], proxy['post_alias']?.['embedding']]) {
      expect(codecOf(expression)).toEqual({
        codecId: 'pgvector/vector@1',
        typeParams: { length: 1536 },
      });
      expect(expression).not.toHaveProperty('codec');
    }
  });

  it('tableToScope gives a list column a scope field with the element nullability the contract declares', () => {
    const listColumn = (elementNullable: boolean) => ({
      many: { elementNullable },
      codecId: 'pg/text@1',
      dataType: 'pg/text',
      nullable: false,
    });
    const table: StorageTable = {
      columns: { tags: listColumn(false), labels: listColumn(true) },
      primaryKey: { columns: ['tags'] },
      uniques: [],
      indexes: [],
      foreignKeys: [],
    };
    const storage = new SqlStorage({
      storageHash: coreHash('h'),
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: createTestSqlNamespace({
          id: UNBOUND_NAMESPACE_ID,
          entries: { table: { Post: table } },
        }),
      },
    });
    const scope = tableToScope('post', table, {
      storage,
      namespaceId: UNBOUND_NAMESPACE_ID,
      tableName: 'Post',
    });
    expect(scope.namespaces['post']).toEqual({
      tags: {
        codecId: 'pg/text@1',
        nullable: false,
        many: true,
        elementNullable: false,
        codec: { codecId: 'pg/text@1', many: true },
      },
      labels: {
        codecId: 'pg/text@1',
        nullable: false,
        many: true,
        elementNullable: true,
        codec: { codecId: 'pg/text@1', many: true },
      },
    });
  });

  it('derives the declared codec for top-level fields without a codec ref', () => {
    const ambiguousScope = {
      topLevel: { name: { codecId: 'pg/text@1', nullable: false } },
      namespaces: {
        users: { name: { codecId: 'pg/text@1', nullable: false } },
        members: { name: { codecId: 'pg/text@1', nullable: false } },
      },
    } as const;
    const proxy = createFieldProxy(ambiguousScope);
    const nameExpr = proxy.name as ExpressionImpl;

    expect(codecOf(nameExpr)).toEqual({ codecId: 'pg/text@1' });
  });
});
