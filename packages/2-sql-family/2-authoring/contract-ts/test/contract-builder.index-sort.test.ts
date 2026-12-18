import type { FamilyPackRef, TargetPackRef } from '@internal/framework-components/components';
import { defineIndexTypes } from '@internal/sql-contract/index-types';
import { type } from 'arktype';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { testTypeLookups } from '../../../1-core/contract/test/test-type-lookups';
import { defineContract, field, model, sort } from '../src/contract-builder';
import type {
  ColumnRef,
  DeferredIndexColumn,
  IndexConstraint,
  SortedColumnRef,
} from '../src/contract-dsl';
import { columnDescriptor } from './helpers/column-descriptor';
import { unboundTables } from './unbound-tables';

const int4Column = columnDescriptor('pg/int4@1');
const textColumn = columnDescriptor('pg/text@1');

const bareFamilyPack: FamilyPackRef<'sql'> = {
  kind: 'family',
  id: 'sql',
  familyId: 'sql',
  version: '0.0.1',
};

const postgresTargetPack: TargetPackRef<'sql', 'postgres'> = {
  kind: 'target',
  id: 'postgres',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  defaultNamespaceId: 'public',
};

const sortedIndexPack = {
  kind: 'extension',
  id: 'sorted-index-pack',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  indexTypes: defineIndexTypes().add('sorted_am', { options: type('object'), ordered: true }),
} as const;

const postgresShapedCapabilities = ['db.indexNullsOrder', 'db.returning', 'db.scalarList'];
const mysqlShapedCapabilities = [
  'db.defaultInInsert',
  'db.jsonAgg',
  'db.jsonAggWithoutTruncation',
  'db.outerReferencesInDerivedTables',
  'db.rightJoin',
];
const mariadbShapedCapabilities = ['db.defaultInInsert', 'db.jsonAgg', 'db.rightJoin'];
const sqliteShapedCapabilities = [
  'db.fullJoin',
  'db.insertOnConflictSkip',
  'db.insertOnConflictTarget',
  'db.insertOnConflictWithoutTarget',
  'db.jsonAgg',
  'db.jsonAggWithoutTruncation',
  'db.outerReferencesInDerivedTables',
  'db.returning',
  'db.rightJoin',
];

function scaffold(requiredCapabilities: readonly string[]) {
  return {
    ...testTypeLookups,
    family: bareFamilyPack,
    target: postgresTargetPack,
    createNamespace: createTestSqlNamespace,
    requiredCapabilities,
  };
}

const postFields = () => ({
  id: field.column(int4Column).id(),
  userId: field.column(int4Column).column('user_id'),
  createdAt: field.column(int4Column).column('created_at'),
  title: field.column(textColumn).optional(),
});

type PostCols = {
  readonly userId: ColumnRef<'userId'>;
  readonly createdAt: ColumnRef<'createdAt'>;
  readonly title: ColumnRef<'title'>;
};

function postIndexes(
  indexesOf: (cols: PostCols) => readonly (readonly (ColumnRef | SortedColumnRef)[])[],
  requiredCapabilities: readonly string[] = postgresShapedCapabilities,
) {
  const contract = defineContract(scaffold(requiredCapabilities), () => ({
    models: {
      Post: model('Post', { fields: postFields() }).sql(({ cols, constraints }) => ({
        table: 'post',
        indexes: indexesOf(cols).map((fields) => constraints.index(fields)),
      })),
    },
  }));
  return unboundTables(contract.storage)['post']!.indexes;
}

describe('sort', () => {
  it.each([
    [{ direction: 'desc' }],
    [{ nulls: 'first' }],
    [{ direction: 'asc', nulls: 'last' }],
  ] as const)('keeps the column and the ordering %o as written', (ordering) => {
    const column: ColumnRef<'createdAt'> = { kind: 'columnRef', fieldName: 'createdAt' };
    expect(sort(column, ordering)).toEqual({ kind: 'sortedColumnRef', column, ordering });
  });

  it('throws without a direction or a nulls placement, pointing to the plain column', () => {
    const column: ColumnRef<'createdAt'> = { kind: 'columnRef', fieldName: 'createdAt' };
    expect(() => sort(column, {} as unknown as { readonly direction: 'asc' })).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.INDEX_INVALID',
        message:
          '`sort(createdAt)` needs a direction or a nulls placement; write the plain column for an index column without ordering.',
      }),
    );
  });
});

describe('constraints.index with sorted columns', () => {
  it('lowers a mix of plain and sorted columns to the contract columns, named by column names', () => {
    expect(
      postIndexes((cols) => [
        [
          cols.userId,
          sort(cols.createdAt, { direction: 'desc' }),
          sort(cols.title, { direction: 'asc', nulls: 'last' }),
        ],
      ]),
    ).toEqual([
      {
        name: expect.stringMatching(/^post_user_id_created_at_title_idx_[0-9a-f]{8}$/),
        prefix: 'post_user_id_created_at_title_idx',
        columns: [
          'user_id',
          { name: 'created_at', direction: 'desc' },
          { name: 'title', direction: 'asc', nulls: 'last' },
        ],
        unique: false,
      },
    ]);
  });

  it('refuses a field listed twice', () => {
    expect(() =>
      postIndexes((cols) => [[cols.createdAt, sort(cols.createdAt, { direction: 'desc' })]]),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message: expect.stringContaining('index contains duplicate column "created_at"'),
      }),
    );
  });

  it('hands deferred options the column names, in order', () => {
    const seen: DeferredIndexColumn[][] = [];
    const index: IndexConstraint = {
      kind: 'index',
      fields: ['userId', { field: 'createdAt', direction: 'desc' }],
      type: 'sorted_am',
      options: (columns: readonly DeferredIndexColumn[]) => {
        seen.push([...columns]);
        return { columns: columns.map((column) => column.name).join(',') };
      },
      map: 'post_sorted',
    };
    const contract = defineContract(
      { ...scaffold(postgresShapedCapabilities), extensions: { sortedIndexes: sortedIndexPack } },
      () => ({
        models: {
          Post: model('Post', { fields: postFields() }).sql({ table: 'post', indexes: [index] }),
        },
      }),
    );
    expect({
      seen,
      indexes: unboundTables(contract.storage)['post']!.indexes.map(({ columns, options }) => ({
        columns,
        options,
      })),
    }).toEqual({
      seen: [
        [
          { name: 'user_id', codecId: 'pg/int4@1' },
          { name: 'created_at', codecId: 'pg/int4@1' },
        ],
      ],
      indexes: [
        {
          columns: ['user_id', { name: 'created_at', direction: 'desc' }],
          options: { columns: 'user_id,created_at' },
        },
      ],
    });
  });

  it('serves a foreign key on exactly its columns, so no backing index is derived', () => {
    const User = model('User', { fields: { id: field.column(int4Column).id() } }).sql({
      table: 'user',
    });
    const contract = defineContract(scaffold(postgresShapedCapabilities), () => ({
      models: {
        User,
        Post: model('Post', { fields: postFields() }).sql(({ cols, constraints }) => ({
          table: 'post',
          indexes: [
            constraints.index([sort(cols.userId, { direction: 'desc' })], { map: 'post_user' }),
          ],
          foreignKeys: [constraints.foreignKey(cols.userId, User.refs.id)],
        })),
      },
    }));
    const post = unboundTables(contract.storage)['post']!;
    expect({
      indexes: post.indexes.map((index) => index.columns),
      backing: post.foreignKeys[0]?.index,
    }).toEqual({
      indexes: [[{ name: 'user_id', direction: 'desc' }]],
      backing: { name: 'post_user' },
    });
  });
});

describe('a nulls placement and db.indexNullsOrder', () => {
  it('is accepted on a contract whose list has the key', () => {
    expect(
      postIndexes((cols) => [[sort(cols.title, { direction: 'desc', nulls: 'last' })]]).map(
        (index) => index.columns,
      ),
    ).toEqual([[{ name: 'title', direction: 'desc', nulls: 'last' }]]);
  });

  describe.each([
    ['a MySQL-shaped list', mysqlShapedCapabilities],
    ['a MariaDB-shaped list', mariadbShapedCapabilities],
    ['a SQLite-shaped list', sqliteShapedCapabilities],
  ])('with %s, which lacks the key', (_label, capabilities) => {
    it('is refused, naming the field and the key', () => {
      expect(() =>
        postIndexes((cols) => [[cols.userId, sort(cols.title, { nulls: 'first' })]], capabilities),
      ).toThrow(
        expect.objectContaining({
          code: 'CONTRACT.INDEX_INVALID',
          message:
            'The nulls placement of index field "Post.title" needs the capability `db.indexNullsOrder`, which the contract does not require. A database that does not provide it cannot store a nulls placement in an index. Remove `nulls` from the field and keep its direction, or write the plain field if no direction is left. If your database provides `db.indexNullsOrder`, add it to the contract\'s required capabilities instead.',
        }),
      );
    });

    it('accepts a direction alone', () => {
      expect(
        postIndexes((cols) => [[sort(cols.createdAt, { direction: 'desc' })]], capabilities).map(
          (index) => index.columns,
        ),
      ).toEqual([[{ name: 'created_at', direction: 'desc' }]]);
    });
  });
});

describe('a sorted column where no column order exists', () => {
  const sorted = (fieldName: string) =>
    ({
      kind: 'sortedColumnRef',
      column: { kind: 'columnRef', fieldName },
      ordering: { direction: 'desc' },
    }) as unknown as ColumnRef;

  const User = model('User', { fields: { id: field.column(int4Column).id() } }).sql({
    table: 'user',
  });

  it('is refused in constraints.id', () => {
    expect(() =>
      defineContract(scaffold(postgresShapedCapabilities), () => ({
        models: {
          Post: model('Post', { fields: postFields() }).attributes(({ constraints }) => ({
            id: constraints.id([sorted('userId'), sorted('createdAt')]),
          })),
        },
      })),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.INDEX_INVALID',
        message:
          '`sort(userId)` cannot be written in constraints.id: a primary key has no column order. Write the primary key without sort, and if the order matters add constraints.index([...], { unique: true }) with the sorted columns.',
      }),
    );
  });

  it('is refused in constraints.unique', () => {
    expect(() =>
      defineContract(scaffold(postgresShapedCapabilities), () => ({
        models: {
          Post: model('Post', { fields: postFields() }).attributes(({ constraints }) => ({
            uniques: [constraints.unique(sorted('title'))],
          })),
        },
      })),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.INDEX_INVALID',
        message:
          '`sort(title)` cannot be written in constraints.unique: a unique constraint has no column order. Write constraints.index([...], { unique: true }) for a unique index with ordered columns.',
      }),
    );
  });

  it('is refused in constraints.foreignKey', () => {
    expect(() =>
      defineContract(scaffold(postgresShapedCapabilities), () => ({
        models: {
          User,
          Post: model('Post', { fields: postFields() }).sql(({ constraints }) => ({
            table: 'post',
            foreignKeys: [constraints.foreignKey(sorted('userId'), User.refs.id)],
          })),
        },
      })),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.FOREIGN_KEY_INVALID',
        message:
          '`sort(userId)` cannot be written in constraints.foreignKey: a foreign key takes columns, not their order. Write the plain column.',
      }),
    );
  });
});
