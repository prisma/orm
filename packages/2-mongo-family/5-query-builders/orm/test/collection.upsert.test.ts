import { AsyncIterableResult } from '@internal/framework-components/runtime';
import {
  MongoAndExpr,
  MongoFieldFilter,
  type MongoFilterExpr,
  MongoOrExpr,
  type MongoQueryExecutor,
  type MongoQueryPlan,
} from '@internal/mongo-query-ast/execution';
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

class BSONRegExp {
  readonly _bsontype = 'BSONRegExp';
  constructor(
    readonly pattern: string,
    readonly options = '',
  ) {}
}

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

  const id = (value: string) => MongoFieldFilter.eq('_id', value);

  it.each<[string, MongoFilterExpr]>([
    ['an equality', id('u1')],
    ['$in with one value', MongoFieldFilter.in('_id', ['u1'])],
    ['$all with one value', MongoFieldFilter.of('_id', '$all', ['u1'])],
    ['$or with one branch', MongoOrExpr.of([id('u1')])],
    ['$and with one $in', MongoAndExpr.of([MongoFieldFilter.in('_id', ['u1'])])],
  ])('leaves a filter that is one _id as it is, by %s', async (_, one) => {
    const { executor, plans } = executorOver();
    const { filter, fields } = await commandOf(users(executor).where(one), plans);
    expect(JSON.stringify(filter)).not.toContain('prisma_upsert_inserting');
    expect(filter.kind).toBe(one.kind);
    expect(Object.keys(fields)).toEqual(Object.keys(create));
  });

  it.each<[string, MongoFilterExpr]>([
    [
      'one _id and another condition',
      MongoAndExpr.of([id('u1'), MongoFieldFilter.eq('name', 'A')]),
    ],
    ['$in with two values', MongoFieldFilter.in('_id', ['u1', 'u2'])],
    ['$or with two branches', MongoOrExpr.of([id('u1'), id('u2')])],
    ['a range', MongoFieldFilter.gte('_id', 'u1')],
    ['the same value twice in $in', MongoFieldFilter.in('_id', ['u1', 'u1'])],
    ['$all with a RegExp', MongoFieldFilter.of('_id', '$all', [/^u/ as never])],
    ['$all with a BSONRegExp', MongoFieldFilter.of('_id', '$all', [new BSONRegExp('^u') as never])],
  ])('adds the reserved field to %s, and removes it in the update', async (_, named) => {
    const { executor, plans } = executorOver();
    const { filter, fields } = await commandOf(users(executor).where(named), plans);
    expect(filter).toMatchObject({
      kind: 'and',
      exprs: [
        { kind: named.kind },
        { field: 'prisma_upsert_inserting', op: '$eq', value: null },
        { kind: 'exists', field: 'prisma_upsert_inserting', exists: false },
      ],
    });
    expect(fields['prisma_upsert_inserting']).toMatchObject({ kind: 'fieldRef', path: '$REMOVE' });
  });
});

describe('an operation an upsert refuses', () => {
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

  it('pop of neither end, before anything is sent', async () => {
    const { executor, plans } = executorOver();
    const update: Update = (u) => [u.tags.pop(0 as never)];
    await expect(usersOver(executor).upsert({ create, update })).rejects.toMatchObject({
      code: 'ORM.ARGUMENT_INVALID',
      message:
        'upsert() cannot apply pop to "tags": pop takes 1 for the last item or -1 for the first.',
      meta: { method: 'upsert', field: 'tags' },
    });
    expect(plans).toEqual([]);
  });
});
