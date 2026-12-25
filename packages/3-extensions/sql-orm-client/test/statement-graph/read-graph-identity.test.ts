import { int4Column, textColumn } from '@internal/adapter-postgres/column-types';
import { describe, expect, it } from 'vitest';
import { Collection } from '../../src/collection';
import { readGraph } from '../../src/statement-graph/read-graph';
import type { CollectionState } from '../../src/types';
import { defineContract, field, model, rel } from '../contract-builder';
import { buildTestContextFromContract, createMockRuntime, perRelation } from '../helpers';
import { printGraph } from './print-graph';

const UserBase = model('User', {
  fields: {
    id: field.column(int4Column).id(),
    name: field.column(textColumn),
  },
}).sql({ table: 'users' });

const Log = model('Log', {
  fields: {
    message: field.column(textColumn),
    userId: field.column(int4Column).column('user_id'),
  },
  relations: { author: rel.belongsTo(UserBase, { from: 'userId', to: 'id' }) },
}).sql({ table: 'logs' });

const User = UserBase.relations({
  logs: rel.hasMany(() => Log, { by: 'userId' }),
}).sql({ table: 'users' });

const contract = defineContract({ models: { User, Log } });

const context = buildTestContextFromContract(perRelation(contract));

function collectionOf<ModelName extends 'User' | 'Log'>(modelName: ModelName) {
  return new Collection({ runtime: createMockRuntime(), context }, modelName, {
    namespaceId: 'public',
  });
}

function readGraphOf(modelName: 'User' | 'Log', state: CollectionState) {
  return readGraph({ context, state, modelName, namespaceId: 'public' });
}

function statementsOf(modelName: 'User' | 'Log', state: CollectionState) {
  return printGraph(readGraphOf(modelName, state));
}

describe('a read with includes, one query per relation, from a table with no identity', () => {
  it('matches an include of the top level by the columns of the relation', () => {
    const state = collectionOf('Log').include('author').state;

    expect(statementsOf('Log', state)).toMatchInlineSnapshot(`
      "n1 Find logs
      n2 FindRelated users by (user_id, __prisma_raw_1) <- Rows n1
      n3 NestJoin author <- WholeRows n1, WholeRows n2
      result: n3"
    `);
  });

  it('matches each level by its own rule, the table with a primary key by that key', () => {
    const state = collectionOf('User').include('logs', (logs) => logs.include('author')).state;

    expect(statementsOf('User', state)).toMatchInlineSnapshot(`
      "n1 Find users
      n2 FindRelated logs by (id) <- Rows n1
      n3 FindRelated users by (user_id, __prisma_raw_1) <- Rows n2
      n4 NestJoin author <- WholeRows n2, WholeRows n3
      n5 NestJoin logs <- WholeRows n1, WholeRows n4
      result: n5"
    `);
  });

  it('sends no statement for an include limited to no rows', () => {
    const state = collectionOf('Log').include('author', (author) => author.limit(0)).state;

    expect(statementsOf('Log', state)).toMatchInlineSnapshot(`
      "n1 Find logs
      result: n1"
    `);
  });
});
