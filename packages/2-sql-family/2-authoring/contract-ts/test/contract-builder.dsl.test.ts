import type { Contract } from '@internal/contract/types';
import type { FamilyPackRef, TargetPackRef } from '@internal/framework-components/components';
import type { SqlStorage } from '@internal/sql-contract/types';
import { validateSqlContractFully } from '@internal/sql-contract/validators';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { testTypeLookups } from '../../../1-core/contract/test/test-type-lookups';
import { type ContractInput, defineContract, field, model, rel } from '../src/contract-builder';
import { now } from '../src/default-functions';
import { modelsMapForAssertions, modelsOf } from './contract-test-helpers';
import { crossRef } from './cross-ref-helpers';
import { columnDescriptor } from './helpers/column-descriptor';
import { unboundTables } from './unbound-tables';

const typecheckOnly = process.env['PN_TYPECHECK_ONLY'] === 'true';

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

const int4Column = columnDescriptor('pg/int4@1');
const textColumn = columnDescriptor('pg/text@1');
const timestamptzTemporalColumn = columnDescriptor('pg/timestamptz-temporal@1');

function defineTestContract<
  const Definition extends Omit<
    ContractInput,
    'target' | 'family' | 'createNamespace' | 'codecLookup' | 'dataTypeLookup'
  >,
>(definition: Definition) {
  return defineContract({
    ...testTypeLookups,
    family: bareFamilyPack,
    target: postgresTargetPack,
    createNamespace: createTestSqlNamespace,
    ...definition,
  });
}

type OwnershipRelationCase = {
  readonly label: 'hasMany' | 'hasOne';
  readonly relationName: 'posts' | 'profile';
  readonly targetModelName: 'Post' | 'Profile';
  readonly targetTable: 'blog_post' | 'user_profile';
  readonly expectedCardinality: '1:N' | '1:1';
};

function buildOwnershipRelationContract(ownershipCase: OwnershipRelationCase) {
  const User = model('User', {
    fields: {
      id: field.column(textColumn).id(),
      ...(ownershipCase.label === 'hasMany' ? { email: field.column(textColumn) } : {}),
    },
  });

  const Target = model(ownershipCase.targetModelName, {
    fields: {
      id: field.column(textColumn).id(),
      userId:
        ownershipCase.label === 'hasOne'
          ? field.column(textColumn).column('user_id').unique()
          : field.column(textColumn).column('user_id'),
      ...(ownershipCase.label === 'hasMany' ? { title: field.column(textColumn) } : {}),
    },
  });

  return defineTestContract({
    models: {
      User: User.relations({
        [ownershipCase.relationName]:
          ownershipCase.label === 'hasMany'
            ? rel.hasMany(Target, { by: 'userId' })
            : rel.hasOne(() => Target, { by: 'userId' }),
      }).sql({
        table: 'app_user',
      }),
      [ownershipCase.targetModelName]: Target.relations({
        user: rel.belongsTo(User, { from: 'userId', to: 'id' }),
      }).sql(({ cols, constraints }) => ({
        table: ownershipCase.targetTable,
        foreignKeys: [constraints.foreignKey([cols.userId], [User.refs['id']!])],
      })),
    },
  });
}

describe('contract DSL authoring surface', () => {
  it('lowers inline ids and uniques while keeping sql focused on table/index/fk concerns', () => {
    const types = {
      Role: {
        kind: 'codec-instance',
        codecId: 'app/test-enum@1',
        typeParams: { values: ['USER', 'ADMIN'] },
      },
    } as const;

    const UserBase = model('User', {
      fields: {
        id: field.column(textColumn).id({ name: 'app_user_pkey' }),
        email: field.column(textColumn).unique({ name: 'app_user_email_key' }),
        role: field.column(types.Role),
        createdAt: field.column(timestamptzTemporalColumn).column('created_at').default(now()),
      },
    }).sql({
      table: 'app_user',
    });

    const Post = model('Post', {
      fields: {
        id: field.column(int4Column).id({ name: 'blog_post_pkey' }),
        userId: field.column(textColumn).column('user_id'),
        title: field.column(textColumn),
      },
      relations: {
        user: rel.belongsTo(UserBase, { from: 'userId', to: 'id' }),
      },
    }).sql(({ cols, constraints }) => ({
      table: 'blog_post',
      indexes: [constraints.index([cols.userId], { name: 'blog_post_user_id_idx' })],
      foreignKeys: [
        constraints.foreignKey([cols.userId], [UserBase.refs['id']!], {
          name: 'blog_post_user_id_fkey',
          onDelete: 'cascade',
        }),
      ],
    }));

    const User = UserBase.relations({
      posts: rel.hasMany(() => Post, { by: 'userId' }),
    });

    const contract = defineTestContract({
      storageHash: 'contract-dsl',
      foreignKeyDefaults: { constraint: true, index: false },
      models: {
        User,
        Post,
      },
    });
    const storageTables = unboundTables(contract.storage) as Record<
      string,
      {
        readonly primaryKey?: unknown;
        readonly uniques?: unknown;
        readonly indexes?: unknown;
        readonly foreignKeys?: unknown;
        readonly columns: Record<
          string,
          { readonly default?: unknown; readonly typeParams?: unknown }
        >;
      }
    >;

    expect(contract.target).toBe('postgres');
    expect(contract.storage.storageHash).toBe('contract-dsl');
    expect(storageTables['app_user']).toMatchObject({
      primaryKey: { columns: ['id'], name: 'app_user_pkey' },
      uniques: [{ columns: ['email'], name: 'app_user_email_key' }],
    });
    expect(storageTables['blog_post']).toMatchObject({
      primaryKey: { columns: ['id'], name: 'blog_post_pkey' },
      indexes: [
        {
          name: 'blog_post_user_id_idx_6c952402',
          prefix: 'blog_post_user_id_idx',
          columns: ['user_id'],
          unique: false,
        },
      ],
    });

    const appUserColumns = storageTables['app_user']?.columns;
    expect(appUserColumns?.['created_at']?.default).toEqual({
      kind: 'function',
      expression: 'now()',
    });
    expect(appUserColumns?.['role']?.typeParams).toEqual({ values: ['USER', 'ADMIN'] });
    expect(storageTables['blog_post']?.foreignKeys).toEqual([
      {
        source: { namespaceId: 'public', tableName: 'blog_post', columns: ['user_id'] },
        target: { namespaceId: 'public', tableName: 'app_user', columns: ['id'] },
        name: 'blog_post_user_id_fkey',
        onDelete: 'cascade',
      },
    ]);
    const modelsByName = modelsOf(contract) as Record<
      string,
      {
        fields: Record<string, unknown>;
        relations: Record<string, unknown>;
        storage: { namespaceId: 'unbound'; table: string; fields: Record<string, unknown> };
      }
    >;
    expect(modelsByName['User']?.storage.fields['createdAt']).toEqual({ column: 'created_at' });
    expect(modelsByName['Post']?.storage.fields['userId']).toEqual({ column: 'user_id' });
    expect(modelsByName['User']?.relations).toMatchObject({
      posts: {
        to: crossRef('Post', 'public'),
        cardinality: '1:N',
        on: {
          localFields: ['id'],
          targetFields: ['userId'],
        },
      },
    });
    expect(modelsByName['Post']?.relations).toMatchObject({
      user: {
        to: crossRef('User', 'public'),
        cardinality: 'N:1',
        on: {
          localFields: ['userId'],
          targetFields: ['id'],
        },
      },
    });
  });

  it('keeps field and belongsTo storage overrides local when possible', () => {
    const User = model('User', {
      fields: {
        id: field
          .column(textColumn)
          .id()
          .sql({ id: { name: 'app_user_pkey' } }),
        email: field
          .column(textColumn)
          .unique()
          .sql({ unique: { name: 'app_user_email_key' } }),
      },
    }).sql({
      table: 'app_user',
    });

    const Post = model('Post', {
      fields: {
        id: field.column(int4Column).id({ name: 'blog_post_pkey' }),
        authorId: field.column(textColumn).sql({ column: 'author_id' }),
        createdAt: field.column(timestamptzTemporalColumn).sql({ column: 'created_at' }),
      },
      relations: {
        author: rel
          .belongsTo(User, { from: 'authorId', to: 'id' })
          .sql({ fk: { name: 'blog_post_author_id_fkey', onDelete: 'cascade' } }),
      },
    }).sql({
      table: 'blog_post',
    });

    const contract = defineTestContract({
      foreignKeyDefaults: { constraint: true, index: false },
      models: {
        User,
        Post,
      },
    });

    const tables = unboundTables(contract.storage) as Record<
      string,
      {
        primaryKey?: unknown;
        uniques?: unknown;
        foreignKeys?: unknown;
        columns: Record<string, unknown>;
      }
    >;
    const models = modelsMapForAssertions(contract);
    expect(tables['app_user']?.primaryKey).toEqual({
      columns: ['id'],
      name: 'app_user_pkey',
    });
    expect(tables['app_user']?.uniques).toEqual([
      {
        columns: ['email'],
        name: 'app_user_email_key',
      },
    ]);
    expect(tables['blog_post']?.columns['author_id']).toBeDefined();
    expect(tables['blog_post']?.columns['created_at']).toBeDefined();
    expect(tables['blog_post']?.foreignKeys).toEqual([
      {
        source: {
          namespaceId: 'public',
          tableName: 'blog_post',
          columns: ['author_id'],
        },
        target: { namespaceId: 'public', tableName: 'app_user', columns: ['id'] },
        name: 'blog_post_author_id_fkey',
        onDelete: 'cascade',
      },
    ]);
    expect(models['Post']?.storage.fields['authorId']).toEqual({ column: 'author_id' });
    expect(models['Post']?.storage.fields['createdAt']).toEqual({ column: 'created_at' });
  });

  it.each([
    [
      'unique',
      () =>
        field.column(textColumn).sql({
          unique: { name: 'user_email_key' },
        }),
      /field\.sql\(\{ unique \}\) requires an existing inline \.unique/,
    ],
    [
      'id',
      () =>
        field.column(textColumn).sql({
          id: { name: 'user_pkey' },
        }),
      /field\.sql\(\{ id \}\) requires an existing inline \.id/,
    ],
  ] as const)(
    'rejects field-local %s overlays without the semantic declaration',
    (_label, run, error) => {
      expect(run).toThrow(error);
    },
  );

  it('supports token-based many-to-many relations with lazy through refs', () => {
    const PostTag = model('PostTag', {
      fields: {
        postId: field.column(textColumn).column('post_id'),
        tagId: field.column(textColumn).column('tag_id'),
      },
    }).sql({
      table: 'post_tag',
    });

    const PostBase = model('Post', {
      fields: {
        id: field.column(textColumn).id(),
        title: field.column(textColumn),
      },
    }).sql({
      table: 'post',
    });

    const Tag = model('Tag', {
      fields: {
        id: field.column(textColumn).id(),
        label: field.column(textColumn),
      },
      relations: {
        posts: rel.manyToMany(PostBase, {
          through: () => PostTag,
          from: 'tagId',
          to: 'postId',
        }),
      },
    }).sql({
      table: 'tag',
    });

    const Post = PostBase.relations({
      tags: rel.manyToMany(() => Tag, {
        through: () => PostTag,
        from: 'postId',
        to: 'tagId',
      }),
    });

    const contract = defineTestContract({
      models: {
        Post,
        Tag,
        PostTag,
      },
    });

    const modelsByName = modelsOf(contract) as Record<
      string,
      { relations: Record<string, unknown> }
    >;
    expect(modelsByName['Post']?.relations).toMatchObject({
      tags: {
        to: crossRef('Tag', 'public'),
        cardinality: 'N:M',
      },
    });
    expect(modelsByName['Tag']?.relations).toMatchObject({
      posts: {
        to: crossRef('Post', 'public'),
        cardinality: 'N:M',
      },
    });
  });

  it('supports compound ids and uniques in .attributes(...)', () => {
    const Membership = model('Membership', {
      fields: {
        orgId: field.column(textColumn).column('org_id'),
        userId: field.column(textColumn).column('user_id'),
        role: field.column(textColumn),
      },
    })
      .attributes(({ fields, constraints }) => ({
        id: constraints.id([fields.orgId, fields.userId], {
          name: 'membership_pkey',
        }),
        uniques: [
          constraints.unique([fields.orgId, fields.role], {
            name: 'membership_org_role_key',
          }),
        ],
      }))
      .sql({
        table: 'membership',
      });

    const contract = defineTestContract({
      models: {
        Membership,
      },
    });

    expect(
      (unboundTables(contract.storage) as Record<string, unknown>)['membership'],
    ).toMatchObject({
      primaryKey: {
        columns: ['org_id', 'user_id'],
        name: 'membership_pkey',
      },
      uniques: [
        {
          columns: ['org_id', 'role'],
          name: 'membership_org_role_key',
        },
      ],
    });
  });

  it('rejects duplicate identity columns from .attributes(...) through storage semantics', () => {
    const User = model('User', {
      fields: {
        id: field.column(textColumn),
      },
    })
      .attributes(({ fields, constraints }) => ({
        id: constraints.id([fields.id, fields.id]),
      }))
      .sql({ table: 'app_user' });

    expect(() =>
      defineTestContract({
        models: {
          User,
        },
      }),
    ).toThrow(/Contract semantic validation failed:.*primary key.*duplicate column "id"/);
  });

  it('rejects duplicate unique and index columns through storage semantics', () => {
    const User = model('User', {
      fields: {
        id: field.column(textColumn),
        email: field.column(textColumn),
      },
    })
      .attributes(({ fields, constraints }) => ({
        uniques: [constraints.unique([fields.email, fields.email])],
      }))
      .sql(({ cols, constraints }) => ({
        table: 'app_user',
        indexes: [constraints.index([cols.email, cols.email], { name: 'app_user_email_twice' })],
      }));

    expect(() =>
      defineTestContract({
        models: {
          User,
        },
      }),
    ).toThrow(
      /Contract semantic validation failed:.*unique constraint.*duplicate column "email".*index.*duplicate column "email"/,
    );
  });

  it.each([
    {
      label: 'hasMany',
      relationName: 'posts',
      targetModelName: 'Post',
      targetTable: 'blog_post',
      expectedCardinality: '1:N',
    },
    {
      label: 'hasOne',
      relationName: 'profile',
      targetModelName: 'Profile',
      targetTable: 'user_profile',
      expectedCardinality: '1:1',
    },
  ] as const)(
    'lowers %s ownership relations through the relation pipeline',
    ({ relationName, targetModelName, targetTable, expectedCardinality, ...ownershipCase }) => {
      const contract = buildOwnershipRelationContract({
        relationName,
        targetModelName,
        targetTable,
        expectedCardinality,
        ...ownershipCase,
      });

      const modelsByName = modelsOf(contract) as Record<
        string,
        { relations: Record<string, unknown> }
      >;
      expect(modelsByName['User']?.relations).toMatchObject({
        [relationName]: {
          to: crossRef(targetModelName, 'public'),
          cardinality: expectedCardinality,
          on: {
            localFields: ['id'],
            targetFields: ['userId'],
          },
        },
      });
      expect(modelsByName[targetModelName]?.relations).toMatchObject({
        user: {
          to: crossRef('User', 'public'),
          cardinality: 'N:1',
          on: {
            localFields: ['userId'],
            targetFields: ['id'],
          },
        },
      });
    },
  );

  it('applies root naming defaults and preserves explicit overrides', () => {
    const BlogPost = model('BlogPost', {
      fields: {
        id: field.column(int4Column).id(),
        createdAt: field.column(timestamptzTemporalColumn),
        authorId: field.column(textColumn).column('author_identifier'),
      },
    }).sql(({ cols, constraints }) => ({
      indexes: [constraints.index([cols.authorId], { name: 'blog_post_author_identifier_idx' })],
    }));

    const contract = defineTestContract({
      naming: { tables: 'snake_case', columns: 'snake_case' },
      models: {
        BlogPost,
      },
    });

    const tables = unboundTables(contract.storage) as Record<
      string,
      { columns: Record<string, unknown> }
    >;
    expect(tables['blog_post']).toBeDefined();
    expect(tables['blog_post']?.columns['created_at']).toBeDefined();
    expect(tables['blog_post']?.columns['author_identifier']).toBeDefined();
    const models = modelsMapForAssertions(contract);
    expect(models['BlogPost']?.storage.fields['createdAt']).toEqual({ column: 'created_at' });
    expect(models['BlogPost']?.storage.fields['authorId']).toEqual({
      column: 'author_identifier',
    });
  });

  it.each([
    {
      name: 'table names',
      run: () => {
        const BlogPost = model('BlogPost', {
          fields: {
            id: field.column(int4Column).id(),
          },
        });

        const blogPost = model('blogPost', {
          fields: {
            id: field.column(int4Column).id(),
          },
        });

        return defineTestContract({
          naming: { tables: 'snake_case' },
          models: {
            BlogPost,
            blogPost,
          },
        });
      },
      error: /Models "BlogPost" and "blogPost" both map to table "blog_post"/,
    },
    {
      name: 'column names',
      run: () => {
        const BlogPost = model('BlogPost', {
          fields: {
            id: field.column(int4Column).id(),
            createdAt: field.column(timestamptzTemporalColumn),
            created_at: field.column(timestamptzTemporalColumn),
          },
        });

        return defineTestContract({
          naming: { columns: 'snake_case' },
          models: {
            BlogPost,
          },
        });
      },
      error: /Model "BlogPost" maps both "createdAt" and "created_at" to column "created_at"/,
    },
  ])('rejects duplicate %s after applying naming defaults', ({ run, error }) => {
    expect(run).toThrow(error);
  });

  it('allows the same table name in different namespaces', () => {
    const PublicThing = model('PublicThing', {
      fields: {
        id: field.column(int4Column).id(),
      },
    }).sql({ table: 'thing' });

    const ShadowThing = model('ShadowThing', {
      namespace: 'shadow',
      fields: {
        id: field.column(int4Column).id(),
      },
    }).sql({ table: 'thing' });

    const contract = defineTestContract({
      namespaces: ['shadow'],
      models: { PublicThing, ShadowThing },
    });

    expect(contract.storage.namespaces).toHaveProperty(['public', 'entries', 'table', 'thing']);
    expect(contract.storage.namespaces).toHaveProperty(['shadow', 'entries', 'table', 'thing']);
    expect(contract.domain.namespaces).toHaveProperty(['shadow', 'models', 'ShadowThing']);
  });

  it('resolves an M:N junction to its own namespace when the junction table name collides', () => {
    const PublicRole = model('Role', {
      fields: { id: field.column(textColumn).id() },
    }).sql({ table: 'roles' });
    const PublicUserRole = model('UserRole', {
      fields: {
        userId: field.column(int4Column).column('user_id'),
        roleId: field.column(textColumn).column('role_id'),
      },
    })
      .attributes(({ fields, constraints }) => ({
        id: constraints.id([fields.userId, fields.roleId]),
      }))
      .sql({ table: 'user_roles' });
    const PublicUser = model('User', {
      fields: { id: field.column(int4Column).id() },
    })
      .relations({
        roles: rel.manyToMany(() => PublicRole, {
          through: () => PublicUserRole,
          from: 'userId',
          to: 'roleId',
        }),
      })
      .sql({ table: 'users' });

    const ShadowRole = model('ShadowRole', {
      namespace: 'shadow',
      fields: { id: field.column(textColumn).id() },
    }).sql({ table: 'roles' });
    const ShadowUserRole = model('ShadowUserRole', {
      namespace: 'shadow',
      fields: {
        userId: field.column(int4Column).column('user_id'),
        roleId: field.column(textColumn).column('role_id'),
      },
    })
      .attributes(({ fields, constraints }) => ({
        id: constraints.id([fields.userId, fields.roleId]),
      }))
      .sql({ table: 'user_roles' });
    const ShadowUser = model('ShadowUser', {
      namespace: 'shadow',
      fields: { id: field.column(int4Column).id() },
    })
      .relations({
        roles: rel.manyToMany(() => ShadowRole, {
          through: () => ShadowUserRole,
          from: 'userId',
          to: 'roleId',
        }),
      })
      .sql({ table: 'users' });

    const contract = defineTestContract({
      namespaces: ['shadow'],
      models: {
        User: PublicUser,
        Role: PublicRole,
        UserRole: PublicUserRole,
        ShadowUser,
        ShadowRole,
        ShadowUserRole,
      },
    });

    expect(contract.domain.namespaces).toMatchObject({
      public: {
        models: {
          User: {
            relations: {
              roles: { through: { table: 'user_roles', namespaceId: 'public' } },
            },
          },
        },
      },
      shadow: {
        models: {
          ShadowUser: {
            relations: {
              roles: { through: { table: 'user_roles', namespaceId: 'shadow' } },
            },
          },
        },
      },
    });
  });

  it('rejects duplicate relation names when mixing model relations with .relations()', () => {
    const User = model('User', {
      fields: {
        id: field.column(int4Column).id(),
      },
    });

    const Post = model('Post', {
      fields: {
        id: field.column(int4Column).id(),
        userId: field.column(int4Column),
      },
      relations: {
        user: rel.belongsTo(User, { from: 'userId', to: 'id' }),
      },
    });

    expect(() =>
      Post.relations({
        user: rel.belongsTo(User, { from: 'userId', to: 'id' }),
      }),
    ).toThrow('Model "Post" already defines relation "user".');
  });

  it('rejects belongsTo relations whose field arity does not match the target', () => {
    const User = model('User', {
      fields: {
        id: field.column(int4Column).id(),
      },
    });

    const Membership = model('Membership', {
      fields: {
        id: field.column(int4Column).id(),
        orgId: field.column(int4Column),
        userId: field.column(int4Column),
      },
      relations: {
        user: rel.belongsTo(User, { from: ['orgId', 'userId'], to: 'id' }),
      },
    });

    expect(() =>
      defineTestContract({
        models: {
          User,
          Membership,
        },
      }),
    ).toThrow('Relation "Membership.user" maps 2 source field(s) to 1 target field(s).');
  });

  it('rejects hasMany relations whose child fields do not match the parent identity arity', () => {
    const Post = model('Post', {
      fields: {
        id: field.column(int4Column).id(),
        authorId: field.column(int4Column),
      },
    });

    const User = model('User', {
      fields: {
        orgId: field.column(int4Column),
        id: field.column(int4Column),
      },
      relations: {
        posts: rel.hasMany(Post, { by: 'authorId' }),
      },
    }).attributes(({ fields, constraints }) => ({
      id: constraints.id([fields.orgId, fields.id]),
    }));

    expect(() =>
      defineTestContract({
        models: {
          User,
          Post,
        },
      }),
    ).toThrow(
      'Relation "User.posts" joins on the primary key of model "User", which has 2 field(s), while `by` names 1. Name a field of model "User" in `localFields` for each field in `by`, in the same order.',
    );
  });

  it('rejects many-to-many relations whose through mappings do not match anchor arity', () => {
    const PostTag = model('PostTag', {
      fields: {
        postId: field.column(int4Column),
        postTenantId: field.column(int4Column),
        tagId: field.column(int4Column),
      },
    });

    const Post = model('Post', {
      fields: {
        id: field.column(int4Column).id(),
      },
      relations: {
        tags: rel.manyToMany(() => Tag, {
          through: () => PostTag,
          from: ['postId', 'postTenantId'],
          to: 'tagId',
        }),
      },
    });

    const Tag = model('Tag', {
      fields: {
        id: field.column(int4Column).id(),
      },
    });

    expect(() =>
      defineTestContract({
        models: {
          Post,
          Tag,
          PostTag,
        },
      }),
    ).toThrow(
      'Relation "Post.tags" joins on the primary key of model "Post", which has 1 field(s), while `from` names 2.',
    );
  });

  it('types local refs and named model tokens separately', () => {
    const Post = model('Post', {
      fields: {
        id: field.column(int4Column),
        userId: field.column(int4Column),
        title: field.column(textColumn),
      },
    });

    const User = model('User', {
      fields: {
        id: field.column(int4Column),
        email: field.column(textColumn),
      },
      relations: {
        posts: rel.hasMany(Post, { by: 'userId' }),
      },
    })
      .attributes(({ fields, constraints }) => {
        expectTypeOf(fields.id.fieldName).toEqualTypeOf<'id'>();
        expectTypeOf(fields.email.fieldName).toEqualTypeOf<'email'>();

        // @ts-expect-error relation fields must not appear in attributes field refs
        fields.posts;

        return {
          id: constraints.id(fields.id),
        };
      })
      .sql(({ cols, constraints }) => {
        expectTypeOf(cols.id.fieldName).toEqualTypeOf<'id'>();
        expectTypeOf(cols.email.fieldName).toEqualTypeOf<'email'>();
        expectTypeOf(User.refs['id']!.fieldName).toEqualTypeOf<'id'>();
        expectTypeOf(User.refs['id']!.modelName).toEqualTypeOf<'User'>();
        expectTypeOf(User.ref('email').fieldName).toEqualTypeOf<'email'>();
        expectTypeOf(User.ref('email').modelName).toEqualTypeOf<'User'>();

        // @ts-expect-error relation fields must not appear in sql column refs
        cols.posts;

        // @ts-expect-error relation fields must not appear in model token refs
        User.refs.posts;

        // @ts-expect-error unknown field names must not appear in model token refs
        User.ref('posts');

        return {
          indexes: [constraints.index([cols.email])],
        };
      });

    if (typecheckOnly) {
      rel.belongsTo(User, { from: 'userId', to: 'id' });
      rel.hasMany(Post, { by: 'userId' });

      // @ts-expect-error relation targets must expose real scalar fields
      rel.belongsTo(User, { from: 'userId', to: 'posts' });

      // @ts-expect-error relation targets must expose real scalar fields
      rel.hasMany(Post, { by: 'posts' });
    }

    expect(User).toBeDefined();
  });

  it('requires a named model token before cross-model refs are available', () => {
    const Anonymous = model({
      fields: {
        id: field.column(int4Column),
      },
    });

    if (typecheckOnly) {
      // @ts-expect-error unnamed models must not expose token-based cross-model refs
      Anonymous.ref('id');

      // @ts-expect-error unnamed models must not expose token-based cross-model refs
      Anonymous.refs.id;

      // @ts-expect-error unnamed models must not compile as relation targets
      rel.belongsTo(Anonymous, { from: 'id', to: 'id' });

      // @ts-expect-error unnamed models must not compile through lazy relation targets
      rel.hasMany(() => Anonymous, { by: 'id' });
    }

    expect(Anonymous).toBeDefined();
  });

  it('rejects mismatched model token keys during lowering', () => {
    const User = model('User', {
      fields: {
        id: field.column(int4Column).id(),
      },
    });

    expect(() =>
      defineTestContract({
        models: {
          Account: User,
        },
      }),
    ).toThrow('Model token "User" must be assigned to models.User. Received models.Account.');
  });
});

describe('to-one relation nullability', () => {
  function userAndPost(postFields: Record<string, unknown>, relationOptions: object) {
    const User = model('User', {
      fields: { id: field.column(int4Column).id() },
    });
    const Post = model('Post', {
      fields: {
        id: field.column(int4Column).id(),
        ...postFields,
      },
      relations: {
        author: rel.belongsTo(User, { from: 'authorId', to: 'id', ...relationOptions }),
      },
    });
    return defineTestContract({ models: { User, Post } });
  }

  function relationsOf(contract: Contract, modelName: string) {
    return (modelsOf(contract) as Record<string, { relations: Record<string, unknown> }>)[modelName]
      ?.relations;
  }

  it('belongsTo derives nullable from the local fields when no flag is given', () => {
    expect(
      relationsOf(userAndPost({ authorId: field.column(int4Column) }, {}), 'Post'),
    ).toMatchObject({ author: { cardinality: 'N:1', nullable: false } });
    expect(
      relationsOf(userAndPost({ authorId: field.column(int4Column).optional() }, {}), 'Post'),
    ).toMatchObject({ author: { cardinality: 'N:1', nullable: true } });
  });

  it('belongsTo records an explicit optional flag that agrees with the local fields', () => {
    expect(
      relationsOf(
        userAndPost({ authorId: field.column(int4Column).optional() }, { optional: true }),
        'Post',
      ),
    ).toMatchObject({ author: { nullable: true } });
    expect(
      relationsOf(userAndPost({ authorId: field.column(int4Column) }, { optional: false }), 'Post'),
    ).toMatchObject({ author: { nullable: false } });
  });

  it('belongsTo is optional over required fields when it has no foreign key', () => {
    expect(
      relationsOf(userAndPost({ authorId: field.column(int4Column) }, { optional: true }), 'Post'),
    ).toMatchObject({ author: { cardinality: 'N:1', nullable: true } });
  });

  it.each([
    ['a constraint', { onDelete: 'cascade' }, true],
    ['constraint: false', { constraint: false }, false],
  ] as const)(
    'belongsTo over required fields with a foreign key that has %s is refused as optional: %s',
    (_, fk, refused) => {
      const User = model('User', { fields: { id: field.column(int4Column).id() } });
      const Post = model('Post', {
        fields: { id: field.column(int4Column).id(), authorId: field.column(int4Column) },
        relations: {
          author: rel
            .belongsTo(User, { from: 'authorId', to: 'id', optional: true })
            .sql({ fk: { ...fk } }),
        },
      });
      const build = () => defineTestContract({ models: { User, Post } });
      if (refused) {
        expect(build).toThrow(
          expect.objectContaining({
            code: 'CONTRACT.RELATION_INVALID',
            message: expect.stringContaining(
              'Relation "Post.author" is optional but every local field it joins on is required, and its foreign key guarantees the related row',
            ),
            meta: expect.objectContaining({ reason: 'to-one-nullability-mismatch' }),
          }),
        );
      } else {
        expect(relationsOf(build(), 'Post')).toMatchObject({ author: { nullable: true } });
      }
    },
  );

  it.each([
    ['is refused when a key joins the same columns in another order', ['b', 'a'], true],
    ['is accepted when a key joins only one of its columns', ['a'], false],
  ] as const)('an optional belongsTo over two required fields %s', (_, keyFields, refused) => {
    const Target = model('Target', {
      fields: { a: field.column(int4Column), b: field.column(int4Column) },
    }).attributes(({ fields, constraints }) => ({ id: constraints.id([fields.a, fields.b]) }));
    const Source = model('Source', {
      fields: {
        id: field.column(int4Column).id(),
        a: field.column(int4Column),
        b: field.column(int4Column),
      },
      relations: {
        target: rel.belongsTo(Target, { from: ['a', 'b'], to: ['a', 'b'], optional: true }),
      },
    }).sql(({ cols, constraints }) => ({
      foreignKeys: [
        constraints.foreignKey(
          keyFields.map((name) => cols[name]),
          keyFields.map((name) => Target.refs[name]),
        ),
      ],
    }));
    const build = () => defineTestContract({ models: { Target, Source } });
    if (refused) {
      expect(build).toThrow('Relation "Source.target" is optional but every local field');
    } else {
      expect(relationsOf(build(), 'Source')).toMatchObject({ target: { nullable: true } });
    }
  });

  it.each([
    ['is accepted without a foreign key', undefined, false],
    ['is refused with one', {}, true],
  ] as const)('an optional belongsTo to its own model %s', (_, fk, refused) => {
    const Base = model('Category', {
      fields: { id: field.column(int4Column).id(), parentId: field.column(int4Column) },
    });
    const parent = rel.belongsTo(() => Base, { from: 'parentId', to: 'id', optional: true });
    const Category = Base.relations({ parent: fk === undefined ? parent : parent.sql({ fk }) });
    const build = () => defineTestContract({ models: { Category } });
    if (refused) {
      expect(build).toThrow('Relation "Category.parent" is optional but every local field');
    } else {
      expect(relationsOf(build(), 'Category')).toMatchObject({ parent: { nullable: true } });
    }
  });

  it('rejects a required relation over an optional field', () => {
    expect(() =>
      userAndPost({ authorId: field.column(int4Column).optional() }, { optional: false }),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.RELATION_INVALID',
        message: expect.stringContaining('Relation "Post.author" is required'),
      }),
    );
  });

  it('rejects a local field the model does not declare', () => {
    expect(() =>
      userAndPost({ authorId: field.column(int4Column) }, { from: 'missingId' }),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.FIELD_UNKNOWN',
        message: 'Unknown field "Post.missingId" in contract definition',
      }),
    );
  });

  it('hasOne is always nullable, and hasMany carries no flag', () => {
    const UserBase = model('User', { fields: { id: field.column(int4Column).id() } });
    const Profile = model('Profile', {
      fields: {
        id: field.column(int4Column).id(),
        userId: field.column(int4Column).unique(),
      },
      relations: { user: rel.belongsTo(UserBase, { from: 'userId', to: 'id' }) },
    });
    const Post = model('Post', {
      fields: { id: field.column(int4Column).id(), userId: field.column(int4Column) },
      relations: { user: rel.belongsTo(UserBase, { from: 'userId', to: 'id' }) },
    });
    const User = UserBase.relations({
      profile: rel.hasOne(() => Profile, { by: 'userId' }),
      posts: rel.hasMany(() => Post, { by: 'userId' }),
    });
    const contract = defineTestContract({ models: { User, Profile, Post } });
    expect(relationsOf(contract, 'User')).toMatchObject({
      profile: { cardinality: '1:1', nullable: true },
      posts: expect.not.objectContaining({ nullable: expect.anything() }),
    });
  });

  it('hasOne does not accept an optional flag', () => {
    const Profile = model('Profile', {
      fields: { id: field.column(int4Column).id(), userId: field.column(int4Column).unique() },
    });
    // @ts-expect-error the side of a one-to-one relation without the foreign key is always nullable
    rel.hasOne(() => Profile, { by: 'userId', optional: false });
  });
});

describe('self-referential and circular relations', () => {
  it('lowers a self-referential tree relation (parent/children on the same model)', () => {
    const CategoryBase = model('Category', {
      fields: {
        id: field.column(int4Column).id(),
        name: field.column(textColumn),
        parentId: field.column(int4Column).optional(),
      },
    });
    const Category = CategoryBase.relations({
      parent: rel.belongsTo(() => CategoryBase, { from: 'parentId', to: 'id' }),
      children: rel.hasMany(() => CategoryBase, { by: 'parentId' }),
    });

    const contract = defineTestContract({
      models: { Category },
    });

    const categoryModel = (
      modelsOf(contract) as Record<string, { relations: Record<string, unknown> }>
    )['Category'];
    expect(categoryModel?.relations).toMatchObject({
      parent: {
        to: crossRef('Category', 'public'),
        cardinality: 'N:1',
        on: {
          localFields: ['parentId'],
          targetFields: ['id'],
        },
      },
      children: {
        to: crossRef('Category', 'public'),
        cardinality: '1:N',
        on: {
          localFields: ['id'],
          targetFields: ['parentId'],
        },
      },
    });
  });

  it('lowers circular relations (A references B, B references A)', () => {
    const EmployeeBase = model('Employee', {
      fields: {
        id: field.column(int4Column).id(),
        name: field.column(textColumn),
        departmentId: field.column(int4Column),
      },
    });

    const Department = model('Department', {
      fields: {
        id: field.column(int4Column).id(),
        name: field.column(textColumn),
        headId: field.column(int4Column),
      },
      relations: {
        head: rel.belongsTo(EmployeeBase, { from: 'headId', to: 'id' }),
      },
    });

    const Employee = EmployeeBase.relations({
      department: rel.belongsTo(() => Department, { from: 'departmentId', to: 'id' }),
    });

    const contract = defineTestContract({
      models: { Employee, Department },
    });

    const modelsByName = modelsOf(contract) as Record<
      string,
      { relations: Record<string, unknown> }
    >;
    expect(modelsByName['Employee']?.relations).toMatchObject({
      department: {
        to: crossRef('Department', 'public'),
        cardinality: 'N:1',
        on: {
          localFields: ['departmentId'],
          targetFields: ['id'],
        },
      },
    });
    expect(modelsByName['Department']?.relations).toMatchObject({
      head: {
        to: crossRef('Employee', 'public'),
        cardinality: 'N:1',
        on: {
          localFields: ['headId'],
          targetFields: ['id'],
        },
      },
    });
  });

  it('M:N relation round-trips through validateContract with through descriptor intact', () => {
    const UserTag = model('UserTag', {
      fields: {
        userId: field.column(textColumn).column('user_id'),
        tagId: field.column(textColumn).column('tag_id'),
      },
    })
      .attributes(({ fields, constraints }) => ({
        id: constraints.id([fields.userId, fields.tagId]),
      }))
      .sql({ table: 'user_tag' });

    const TagBase = model('Tag', {
      fields: {
        id: field.column(textColumn).id(),
        name: field.column(textColumn),
      },
    }).sql({ table: 'tag' });

    const UserBase = model('User', {
      fields: {
        id: field.column(textColumn).id(),
        email: field.column(textColumn),
      },
    });

    const Tag = TagBase.relations({
      users: rel.manyToMany(() => UserBase, {
        through: () => UserTag,
        from: 'tagId',
        to: 'userId',
      }),
    });

    const User = UserBase.relations({
      tags: rel.manyToMany(() => Tag, {
        through: () => UserTag,
        from: 'userId',
        to: 'tagId',
      }),
    }).sql({ table: 'app_user' });

    const contract = defineTestContract({
      models: { User, Tag, UserTag },
    });

    expect(() => validateSqlContractFully<Contract<SqlStorage>>(contract)).not.toThrow();

    const contractModels = modelsOf(contract) as Record<
      string,
      { relations: Record<string, unknown> }
    >;
    expect(contractModels['User']?.relations).toMatchObject({
      tags: {
        to: crossRef('Tag', 'public'),
        cardinality: 'N:M',
        through: {
          table: 'user_tag',
          parentColumns: ['user_id'],
          childColumns: ['tag_id'],
          targetColumns: ['id'],
        },
      },
    });
    expect(contractModels['Tag']?.relations).toMatchObject({
      users: {
        to: crossRef('User', 'public'),
        cardinality: 'N:M',
        through: {
          table: 'user_tag',
          parentColumns: ['tag_id'],
          childColumns: ['user_id'],
          targetColumns: ['id'],
        },
      },
    });
  });
});
