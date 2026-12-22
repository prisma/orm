import { int4Column, textColumn } from '@internal/adapter-postgres/column-types';
import { createPostgresAdapter } from '@internal/adapter-postgres/test';
import { blindCast } from '@internal/utils/casts';
import { describe, expect, it } from 'vitest';
import type { PostgresContract } from '../../../3-targets/postgres/2-adapter/src/core/types';
import { Collection } from '../src/collection';
import { compileSelectWithIncludes } from '../src/query-plan-select';
import type { CollectionState } from '../src/types';
import { field, model, rel } from './contract-builder';
import { defineContractWithTables } from './contract-with-tables';
import {
  buildMixedPolyContract,
  buildTestContextFromContract,
  createMockRuntime,
  getTestAggregates,
  getTestContext,
} from './helpers';

interface RuntimeCollection {
  readonly state: CollectionState;
  select(...fields: string[]): RuntimeCollection;
  include(
    relation: string,
    refine?: (related: RuntimeCollection) => RuntimeCollection,
  ): RuntimeCollection;
}

const longRelation = `reviewer${'r'.repeat(60)}`;

const UserBase = model('User', {
  fields: { id: field.column(int4Column).id(), name: field.column(textColumn) },
}).sql({ table: 'users' });
const Post = model('Post', {
  fields: {
    id: field.column(int4Column).id(),
    authorId: field.column(int4Column).column('author'),
    reviewerId: field.column(int4Column).column('reviewer_id'),
    editorId: field.column(int4Column).column('Editor'),
  },
  relations: {
    author: rel.belongsTo(UserBase, { from: 'authorId', to: 'id' }),
    author_2: rel.belongsTo(UserBase, { from: 'reviewerId', to: 'id' }),
    editor: rel.belongsTo(UserBase, { from: 'editorId', to: 'id' }),
    reviewer: rel.belongsTo(UserBase, { from: 'reviewerId', to: 'id' }),
    [longRelation]: rel.belongsTo(UserBase, { from: 'reviewerId', to: 'id' }),
  },
}).sql({ table: 'posts' });
const User = UserBase.relations({
  posts: rel.hasMany(() => Post, { by: 'authorId' }),
}).sql({ table: 'users' });

const context = buildTestContextFromContract(defineContractWithTables({ User, Post }, []));
const { contract } = context;

function collectionOf(modelName: string): RuntimeCollection {
  const collection: unknown = new Collection({ runtime: createMockRuntime(), context }, modelName, {
    namespaceId: 'public',
  });
  return collection as RuntimeCollection;
}

function aliasesOf(...relations: string[]): readonly (string | undefined)[] {
  return relations
    .reduce((posts, relation) => posts.include(relation), collectionOf('Post'))
    .state.includes.map((include) => include.alias);
}

function sqlOf(modelName: string, collection: RuntimeCollection): string {
  const plan = compileSelectWithIncludes(
    contract,
    getTestAggregates(),
    modelName,
    collection.state,
  );
  return createPostgresAdapter().lower(plan.ast, {
    contract: blindCast<PostgresContract, 'the test contract targets postgres'>(contract),
    params: plan.params,
  }).sql;
}

describe('the name an include has in a storage row', () => {
  it('is the relation name when no column of the table has it', () => {
    expect(aliasesOf('reviewer')).toEqual(['reviewer']);
  });

  it('is numbered when a column of the table has it, also in another case', () => {
    expect(aliasesOf('author', 'editor')).toEqual(['author_2', 'editor_2']);
  });

  it('stays apart from the other includes, in either order', () => {
    expect({
      numberedLast: aliasesOf('author', 'author_2'),
      numberedFirst: aliasesOf('author_2', 'author'),
    }).toEqual({
      numberedLast: ['author_2', 'author_2_2'],
      numberedFirst: ['author_2', 'author_3'],
    });
  });

  it('has at most 63 bytes', () => {
    expect(aliasesOf(longRelation)).toEqual([longRelation.slice(0, 63)]);
  });

  it('stays apart from the label of a column of a variant stored in its own table', () => {
    const raw = buildMixedPolyContract();
    const base = raw.domain.namespaces.public.models;
    const task = Object.entries(base).find(([name]) => name === 'Task')?.[1];
    Object.assign(task?.relations ?? {}, {
      features__priority: Object.values(task?.relations ?? {})[0],
    });
    const tasks: unknown = new Collection(
      { runtime: createMockRuntime(), context: { ...getTestContext(), contract: raw } },
      'Task',
      { namespaceId: 'public' },
    );

    expect(
      (tasks as RuntimeCollection)
        .include('features__priority')
        .state.includes.map(({ alias }) => alias),
    ).toEqual(['features__priority_2']);
  });

  it('is the alias in the row the include is selected in, and in the JSON of the include above it', () => {
    expect(
      sqlOf(
        'User',
        collectionOf('User')
          .select('id')
          .include('posts', (posts) =>
            posts.select('authorId').include('author', (author) => author.select('name')),
          ),
      ),
    ).toMatchInlineSnapshot(
      `"SELECT "users"."id" AS "id", (SELECT coalesce(json_agg(json_build_object('author', "posts__rows"."author", 'author_2', "posts__rows"."author_2")), json_build_array()) AS "posts" FROM (SELECT "posts"."author" AS "author", (SELECT coalesce(json_agg(json_build_object('name', "author__rows"."name")), json_build_array()) AS "author" FROM (SELECT "users_2"."name" AS "name" FROM "public"."users" AS "users_2" WHERE "users_2"."id" = "posts"."author") AS "author__rows") AS "author_2" FROM "public"."posts" WHERE "posts"."author" = "users"."id") AS "posts__rows") AS "posts" FROM "public"."users""`,
    );
  });
});
