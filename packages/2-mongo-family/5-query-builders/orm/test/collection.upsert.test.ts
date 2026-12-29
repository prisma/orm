import { AsyncIterableResult } from '@internal/framework-components/runtime';
import type { MongoQueryExecutor, MongoQueryPlan } from '@internal/mongo-query-ast/execution';
import { describe, expect, it } from 'vitest';
import type { Contract } from '../../../1-foundation/mongo-contract/test/fixtures/orm-contract';
import ormContractJson from '../../../1-foundation/mongo-contract/test/fixtures/orm-contract.json';
import { createMongoCollection } from '../src/collection';
import { collectionContext } from './collection-context';

const contract = ormContractJson as unknown as Contract;

const create = {
  name: 'Alice',
  email: 'a@b.c',
  loginCount: 0,
  tags: ['x'],
  homeAddress: { city: 'Paris', country: 'FR' },
};

/** An executor that fails each command with `error`, or else returns one document. */
function executorOver(error?: unknown) {
  const plans: MongoQueryPlan[] = [];
  const executor: MongoQueryExecutor = {
    query<Row>(plan: MongoQueryPlan<Row>): AsyncIterableResult<Row> {
      plans.push(plan as MongoQueryPlan);
      async function* rows(): AsyncGenerator<Row> {
        if (error !== undefined) throw error;
        yield { _id: 'id-1', name: 'Alice' } as Row;
      }
      return new AsyncIterableResult(rows());
    },
    execute: () => expect.unreachable(),
  };
  return { executor, plans };
}

function usersOver(executor: MongoQueryExecutor) {
  return createMongoCollection(collectionContext(contract, executor), 'User').where({
    email: 'a@b.c',
  });
}

describe('an upsert that fails', () => {
  it.each([
    ['with an update', { name: 'Bob' }],
    ['with an empty update', {}],
  ])('gives the caller a duplicate-key error after one command, %s', async (_, update) => {
    const error = Object.assign(new Error('duplicate'), { code: 11000 });
    const { executor, plans } = executorOver(error);
    await expect(usersOver(executor).upsert({ create, update })).rejects.toBe(error);
    expect(plans).toHaveLength(1);
  });
});

describe('the command of an upsert', () => {
  async function commandOf(users: ReturnType<typeof usersOver>, plans: MongoQueryPlan[]) {
    await users.upsert({ create, update: { name: 'Bob' } });
    const command = plans[0]?.command;
    if (command?.kind !== 'findOneAndUpdate') return expect.unreachable();
    const update = command.update as unknown as ReadonlyArray<{ fields: Record<string, unknown> }>;
    return { filter: command.filter, fields: update[0]?.fields ?? {} };
  }

  it('leaves _id out when create holds none', async () => {
    const { executor, plans } = executorOver();
    const { fields } = await commandOf(usersOver(executor), plans);
    expect(Object.keys(fields)).toEqual(Object.keys(create));
  });

  const users = (executor: MongoQueryExecutor) =>
    createMongoCollection(collectionContext(contract, executor), 'User');

  it('leaves a filter that is one equality on _id as it is', async () => {
    const { executor, plans } = executorOver();
    const { filter, fields } = await commandOf(users(executor).where({ _id: 'u1' }), plans);
    expect(filter).toMatchObject({ kind: 'field', field: '_id', op: '$eq' });
    expect(Object.keys(fields)).toEqual(Object.keys(create));
  });

  it('adds the reserved field to any other filter that names _id, and removes it in the update', async () => {
    const { executor, plans } = executorOver();
    const filtered = users(executor).where({ _id: 'u1' }).where({ name: 'Alice' });
    const { filter, fields } = await commandOf(filtered, plans);
    expect(filter).toMatchObject({
      kind: 'and',
      exprs: [
        { kind: 'and', exprs: [{ field: '_id' }, { field: 'name' }] },
        { field: 'prisma_upsert_inserting', op: '$eq', value: null },
        { kind: 'exists', field: 'prisma_upsert_inserting', exists: false },
      ],
    });
    expect(fields['prisma_upsert_inserting']).toMatchObject({ kind: 'fieldRef', path: '$REMOVE' });
  });
});

describe('an operation an upsert refuses', () => {
  class BSONRegExp {
    readonly _bsontype = 'BSONRegExp';
    constructor(
      readonly pattern: string,
      readonly options = '',
    ) {}
  }

  type Update = Parameters<ReturnType<typeof usersOver>['upsert']>[0]['update'];

  it.each<[string, Update]>([
    ['cannot apply push to "tags"', (u) => [u.tags.push({ $each: ['a'] } as never)]],
    ['cannot apply addToSet to "tags"', (u) => [u.tags.addToSet({ $each: ['a'] } as never)]],
    ['cannot apply pull to "tags"', (u) => [u.tags.pull({ $in: ['a'] } as never)]],
    ['cannot apply pull to "tags"', (u) => [u.tags.pull({ label: 'a' } as never)]],
    ['cannot apply pull to "tags"', (u) => [u.tags.pull(/a/ as never)]],
    ['cannot apply pull to "tags"', (u) => [u.tags.pull(new BSONRegExp('^a') as never)]],
    [
      'cannot apply pull to "tags": it cannot match a document in a list',
      (u) => [u.tags.pull({ _bsontype: 'BSONRegExp', pattern: 'a' } as never)],
    ],
  ])('%s', async (message, update) => {
    const { executor, plans } = executorOver();
    await expect(usersOver(executor).upsert({ create, update })).rejects.toMatchObject({
      code: 'ORM.OPERATION_UNSUPPORTED',
      message: expect.stringContaining(message),
      meta: { method: 'upsert' },
    });
    expect(plans).toEqual([]);
  });
});
