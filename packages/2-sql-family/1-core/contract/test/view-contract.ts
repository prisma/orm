import { coreHash, crossRef } from '@internal/contract/types';
import { createContract } from '@repo/test-utils';
import type { SqlStorage } from '../src/types';

export const int4 = { dataType: 'pg/int4', codecId: 'pg/int4@1', nullable: false } as const;

const intField = (nullable = false) => ({
  nullable,
  type: { kind: 'scalar', codecId: 'pg/int4@1' },
});

export const tableOf = (
  columns: Record<string, unknown>,
  rest: { readonly foreignKeys?: readonly unknown[] } = {},
) => ({ columns, uniques: [], indexes: [], foreignKeys: [], ...rest });

function storedContractOf(
  models: Record<string, unknown>,
  entries: Record<string, unknown>,
  execution?: unknown,
) {
  const { storage: _storage, domain: _domain, ...envelope } = createContract<SqlStorage>();
  return JSON.parse(
    JSON.stringify({
      ...envelope,
      roots: {},
      execution,
      domain: { namespaces: { public: { models } } },
      storage: {
        storageHash: coreHash('test'),
        namespaces: { public: { id: 'public', entries } },
      },
    }),
  );
}

/**
 * A stored contract, as parsed JSON: `Stock` in a table, and `Metadata`, read from the view `stock_metadata`, with a relation each way.
 */
export function contractWithView(
  overrides: {
    readonly view?: Record<string, unknown>;
    readonly tables?: Record<string, unknown>;
    readonly entries?: Record<string, unknown>;
    readonly metadata?: Record<string, unknown>;
    readonly stockRelations?: Record<string, unknown>;
    readonly models?: Record<string, unknown>;
    readonly execution?: unknown;
  } = {},
) {
  return storedContractOf(
    {
      Stock: {
        fields: { id: intField() },
        relations: {
          metadata: {
            to: crossRef('Metadata', 'public'),
            cardinality: '1:1',
            nullable: true,
            on: { localFields: ['id'], targetFields: ['stockId'] },
          },
          ...overrides.stockRelations,
        },
        storage: { table: 'stock', namespaceId: 'public', fields: { id: { column: 'id' } } },
      },
      Metadata: {
        fields: { stockId: intField(), total: intField(true) },
        relations: {
          stock: {
            to: crossRef('Stock', 'public'),
            cardinality: 'N:1',
            nullable: false,
            on: { localFields: ['stockId'], targetFields: ['id'] },
          },
        },
        storage: {
          view: 'stock_metadata',
          namespaceId: 'public',
          fields: { stockId: { column: 'stock_id' }, total: { column: 'total' } },
        },
        ...overrides.metadata,
      },
      ...overrides.models,
    },
    {
      table: {
        stock: { ...tableOf({ id: int4 }), primaryKey: { columns: ['id'] } },
        ...overrides.tables,
      },
      view: {
        stock_metadata: {
          columns: { stock_id: int4, total: { ...int4, nullable: true } },
          uniqueKeys: [{ columns: ['stock_id'] }],
          control: 'external',
          ...overrides.view,
        },
      },
      ...overrides.entries,
    },
    overrides.execution,
  );
}

export const idModel = (table: string) => ({
  fields: { id: intField() },
  relations: {},
  storage: { table, namespaceId: 'public', fields: { id: { column: 'id' } } },
});

export const authorForeignKey = {
  source: { namespaceId: 'public', tableName: 'post', columns: ['author_id'] },
  target: { namespaceId: 'public', tableName: 'user', columns: ['id'] },
};

/** A stored contract, as parsed JSON: `Post` and `User` in tables, with the relation `author` over `Post.authorId`. */
export function contractWithAuthor(options: {
  readonly nullable: boolean;
  readonly foreignKey?: unknown;
  readonly authorIdNullable?: boolean;
}) {
  const nullable = options.authorIdNullable ?? false;
  return storedContractOf(
    {
      User: idModel('user'),
      Post: {
        fields: { authorId: intField(nullable) },
        relations: {
          author: {
            to: crossRef('User', 'public'),
            cardinality: 'N:1',
            nullable: options.nullable,
            on: { localFields: ['authorId'], targetFields: ['id'] },
          },
        },
        storage: {
          table: 'post',
          namespaceId: 'public',
          fields: { authorId: { column: 'author_id' } },
        },
      },
    },
    {
      table: {
        user: { ...tableOf({ id: int4 }), primaryKey: { columns: ['id'] } },
        post: tableOf(
          { author_id: { ...int4, nullable } },
          { foreignKeys: options.foreignKey === undefined ? [] : [options.foreignKey] },
        ),
      },
    },
  );
}
