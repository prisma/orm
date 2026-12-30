import { int4Column, textColumn } from '@internal/adapter-postgres/column-types';
import type { ExtensionPackRef } from '@internal/framework-components/components';
import { extensionModel } from '@internal/sql-contract-ts/contract-builder';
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
  nextActions: [
    {
      kind: 'user-choice',
      label:
        'Remove "user" from the include, filter or nested write, and use the field "userId" of Profile directly, by value.',
    },
  ],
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
