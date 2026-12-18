import { int4Column, textColumn } from '@internal/adapter-postgres/column-types';
import { crossRef } from '@internal/contract/types';
import { assembleDataTypes } from '@internal/framework-components/codec';
import type { ExtensionPackRef } from '@internal/framework-components/components';
import {
  buildSqlContractFromDefinition,
  extensionModel,
  type ModelNode,
} from '@internal/sql-contract-ts/contract-builder';
import { assemblePostgresCodecRegistryWithBuiltins } from '@internal/target-postgres/codecs';
import postgresPack from '@internal/target-postgres/pack';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { describe, expect, it } from 'vitest';
import { Collection } from '../src/collection';
import { defineContract, field, model, rel } from './contract-builder';
import { buildTestContextFromContract, createMockRuntime } from './helpers';

const supabasePack: ExtensionPackRef<'sql', 'postgres'> = {
  kind: 'extension',
  id: 'supabase',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
};

const SupabaseAuthUser = extensionModel(
  'AuthUser',
  { namespace: 'auth', fields: { id: field.column(int4Column).id() }, table: 'users' },
  'supabase',
);

const AppAuthUser = model('AuthUser', {
  namespace: 'auth',
  fields: { id: field.column(int4Column).id(), email: field.column(textColumn) },
}).sql({ table: 'app_users' });

const Post = model('Post', {
  fields: { id: field.column(int4Column).id(), profileId: field.column(int4Column) },
}).sql({ table: 'post' });

const Profile = model('Profile', {
  fields: { id: field.column(int4Column).id(), userId: field.column(int4Column) },
  relations: {
    user: rel.belongsTo(SupabaseAuthUser, { from: 'userId', to: 'id' }),
    posts: rel.hasMany(() => Post, { by: 'profileId' }),
  },
}).sql({ table: 'profile' });

const contract = defineContract({
  namespaces: ['public', 'auth'],
  extensions: { supabase: supabasePack },
  models: { Profile, Post, AuthUser: AppAuthUser },
});

interface LooseCollection {
  include(relation: string): LooseCollection;
  where(filter: (model: Record<string, { some(): unknown }>) => unknown): LooseCollection;
  select(...fields: string[]): LooseCollection;
  variant(value: string): LooseCollection;
  create(data: Record<string, unknown>): Promise<unknown>;
  all(): Promise<unknown>;
}

const supabaseRuntime = {
  ...supabasePack,
  codecs: () => [],
  create() {
    return { familyId: 'sql' as const, targetId: 'postgres' as const };
  },
};

function profiles() {
  const runtime = createMockRuntime();
  const context = buildTestContextFromContract(contract, { extensions: [supabaseRuntime] });
  const collection = new Collection({ runtime, context }, 'Profile', {
    namespaceId: 'public',
  }) as unknown as LooseCollection;
  return { runtime, collection };
}

const relationOtherSpace = {
  code: 'ORM.RELATION_OTHER_SPACE',
  message:
    'Relation "user" on model "Profile" points to a model in contract space "supabase", so a query cannot follow it.',
  why: 'Querying across contract spaces is not supported. A relation into another contract space exists so the database enforces its foreign key.',
  fix: 'Remove "user" from the include, filter or nested write, and use the field "userId" of Profile directly, by value.',
  meta: { model: 'Profile', relation: 'user', space: 'supabase' },
};

describe('a relation to a model in another contract space', () => {
  it('refuses include, rather than reading the application model with the same name', () => {
    const { runtime, collection } = profiles();

    expect(() => collection.include('user')).toThrow(expect.objectContaining(relationOtherSpace));
    expect(runtime.executions).toEqual([]);
  });

  it('refuses a relation filter', () => {
    const { runtime, collection } = profiles();

    expect(() => collection.where((profile) => profile['user']?.some())).toThrow(
      expect.objectContaining(relationOtherSpace),
    );
    expect(runtime.executions).toEqual([]);
  });

  it('refuses a nested write', async () => {
    const { runtime, collection } = profiles();

    await expect(
      collection.create({
        id: 1,
        userId: 5,
        user: (users: { connect(criterion: object): unknown }) => users.connect({ id: 5 }),
      }),
    ).rejects.toMatchObject(relationOtherSpace);
    expect(runtime.executions).toEqual([]);
  });

  describe('leaves queries that do not follow it working', () => {
    it('includes a relation of the same model in this contract space', async () => {
      const { runtime, collection } = profiles();
      runtime.setNextResults([[{ id: 1, posts: '[{"id":10,"profileId":1}]' }]]);

      await expect(collection.select('id').include('posts').all()).resolves.toEqual([
        { id: 1, posts: [{ id: 10, profileId: 1 }] },
      ]);
      expect(runtime.executions).toHaveLength(1);
    });

    it('filters through a relation of the same model in this contract space', async () => {
      const { runtime, collection } = profiles();
      runtime.setNextResults([[{ id: 1, userId: 5 }]]);

      await expect(
        collection
          .where((profile) => profile['posts']?.some())
          .select('id', 'userId')
          .all(),
      ).resolves.toEqual([{ id: 1, userId: 5 }]);
      expect(runtime.executions).toHaveLength(1);
    });

    it('creates a row without a nested write', async () => {
      const { runtime, collection } = profiles();
      runtime.setNextResults([[{ id: 1, userId: 5 }]]);

      await expect(collection.create({ id: 1, userId: 5 })).resolves.toEqual({ id: 1, userId: 5 });
      expect(runtime.executions).toHaveLength(1);
    });
  });
});

function taskContract() {
  const dataTypeLookup = assembleDataTypes([postgresPack]).lookup;
  const codecLookup = assemblePostgresCodecRegistryWithBuiltins([], dataTypeLookup);
  const int4 = { codecId: 'pg/int4@1' } as const;
  const text = { codecId: 'pg/text@1' } as const;
  const ownerId = {
    fieldName: 'ownerId',
    columnName: 'owner_id',
    descriptor: int4,
    nullable: true,
  };
  const models: readonly ModelNode[] = [
    {
      modelName: 'Task',
      tableName: 'task',
      namespaceId: 'public',
      fields: [
        { fieldName: 'id', columnName: 'id', descriptor: int4, nullable: false },
        { fieldName: 'type', columnName: 'type', descriptor: text, nullable: false },
        ownerId,
      ],
      id: { columns: ['id'] },
      discriminator: { field: 'type' },
      variants: { bug: crossRef('Bug', 'public') },
    },
    {
      modelName: 'Bug',
      tableName: 'task',
      namespaceId: 'public',
      sharesBaseTable: true,
      fields: [ownerId],
      base: crossRef('Task', 'public'),
      relations: [
        {
          fieldName: 'owner',
          toModel: 'AuthUser',
          toTable: 'users',
          cardinality: 'N:1',
          nullable: true,
          spaceId: 'supabase',
          namespaceId: 'auth',
          on: {
            parentTable: 'task',
            parentColumns: ['owner_id'],
            childTable: 'users',
            childColumns: ['id'],
          },
        },
      ],
    },
  ];
  return buildSqlContractFromDefinition(
    {
      warnings: undefined,
      target: postgresPack,
      createNamespace: postgresCreateNamespace,
      extensions: { supabase: supabasePack },
      models,
    },
    codecLookup,
    dataTypeLookup,
  );
}

function bugs() {
  const runtime = createMockRuntime();
  const context = buildTestContextFromContract(taskContract(), { extensions: [supabaseRuntime] });
  const collection = new Collection({ runtime, context }, 'Task', {
    namespaceId: 'public',
  }) as unknown as LooseCollection;
  return { runtime, collection: collection.variant('bug') };
}

const variantRelationOtherSpace = {
  code: 'ORM.RELATION_OTHER_SPACE',
  meta: { model: 'Bug', relation: 'owner', space: 'supabase' },
};

describe('a relation of a variant to a model in another contract space', () => {
  it('refuses include', () => {
    const { runtime, collection } = bugs();

    expect(() => collection.include('owner')).toThrow(
      expect.objectContaining(variantRelationOtherSpace),
    );
    expect(runtime.executions).toEqual([]);
  });

  it('refuses a relation filter', () => {
    const { runtime, collection } = bugs();

    expect(() => collection.where((bug) => bug['owner']?.some())).toThrow(
      expect.objectContaining(variantRelationOtherSpace),
    );
    expect(runtime.executions).toEqual([]);
  });
});
