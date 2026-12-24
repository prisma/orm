import { AsyncIterableResult } from '@internal/framework-components/runtime';
import { recordDriverError } from '@internal/mongo-query-ast/driver-errors';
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

/** An executor whose driver refuses the command with each of `errors` in turn, then returns one document. */
function failingExecutor(...errors: unknown[]) {
  const plans: MongoQueryPlan[] = [];
  const executor: MongoQueryExecutor = {
    query<Row>(plan: MongoQueryPlan<Row>): AsyncIterableResult<Row> {
      plans.push(plan as MongoQueryPlan);
      async function* rows(): AsyncGenerator<Row> {
        if (errors.length > 0) {
          const error = errors.shift();
          recordDriverError(error, plan);
          throw error;
        }
        yield { _id: 'id-1', name: 'Alice' } as Row;
      }
      return new AsyncIterableResult(rows());
    },
    execute: () => expect.unreachable(),
  };
  return { executor, plans };
}

function usersOver(executor: Parameters<typeof collectionContext>[1]) {
  return createMongoCollection(collectionContext(contract, executor), 'User').where({
    email: 'a@b.c',
  });
}

const duplicateKey = (message: string, code: unknown = 11000) =>
  Object.assign(new Error(message), { code });

const int32 = (value: number) => ({ _bsontype: 'Int32', value, valueOf: () => value });

describe('a second attempt of an upsert', () => {
  it.each([
    ['with an update', { name: 'Bob' }],
    ['with an empty update', {}],
  ])('sends the same command once more after a duplicate key, %s', async (_, update) => {
    const { executor, plans } = failingExecutor(duplicateKey('first'));
    expect(await usersOver(executor).upsert({ create, update })).toEqual({
      _id: 'id-1',
      name: 'Alice',
    });
    expect(plans).toHaveLength(2);
    expect(plans[1]?.command).toBe(plans[0]?.command);
  });

  it('recognises the code as a client that does not promote BSON values reports it', async () => {
    const { executor, plans } = failingExecutor(duplicateKey('first', int32(11000)));
    await usersOver(executor).upsert({ create, update: { name: 'Bob' } });
    expect(plans).toHaveLength(2);
  });

  it('gives the caller the second duplicate key as it is', async () => {
    const second = duplicateKey('second');
    const { executor, plans } = failingExecutor(duplicateKey('first'), second);
    await expect(usersOver(executor).upsert({ create, update: { name: 'Bob' } })).rejects.toBe(
      second,
    );
    expect(plans).toHaveLength(2);
  });

  it('gives the caller the first duplicate key in a transaction, after one attempt', async () => {
    const first = duplicateKey('first');
    const { executor, plans } = failingExecutor(first);
    const inTransaction = { ...executor, inTransaction: () => true };
    await expect(usersOver(inTransaction).upsert({ create, update: { name: 'Bob' } })).rejects.toBe(
      first,
    );
    expect(plans).toHaveLength(1);
  });

  it.each([
    ['another server error', duplicateKey('validation', 121)],
    ['an error of ours', duplicateKey('closed', 'DRIVER.NOT_CONNECTED')],
    ['a value that is not an error', 'text'],
  ])('gives the caller %s as it is, after one attempt', async (_, error) => {
    const { executor, plans } = failingExecutor(error);
    await expect(usersOver(executor).upsert({ create, update: { name: 'Bob' } })).rejects.toBe(
      error,
    );
    expect(plans).toHaveLength(1);
  });
});

describe('a duplicate key that is not a refusal of the command', () => {
  it.each<[string, unknown[], (error: Error) => void]>([
    ['thrown before the row arrives', [], () => {}],
    ['thrown after the row arrived', [{ _id: 'id-1' }], () => {}],
    [
      'raised by the driver for another command',
      [],
      (error) => recordDriverError(error, { collection: 'audit' } as MongoQueryPlan),
    ],
  ])('reaches the caller after one attempt, %s', async (_, arrived, record) => {
    const error = duplicateKey('audit');
    record(error);
    let attempts = 0;
    const executor: MongoQueryExecutor = {
      query<Row>(): AsyncIterableResult<Row> {
        attempts++;
        async function* rows(): AsyncGenerator<Row> {
          yield* arrived as Row[];
          throw error;
        }
        return new AsyncIterableResult(rows());
      },
      execute: () => expect.unreachable(),
    };
    await expect(usersOver(executor).upsert({ create, update: { name: 'Bob' } })).rejects.toBe(
      error,
    );
    expect(attempts).toBe(1);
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
    const { executor, plans } = failingExecutor();
    const { fields } = await commandOf(usersOver(executor), plans);
    expect(Object.keys(fields)).toEqual(Object.keys(create));
  });

  it('adds the reserved field to a filter that names _id, and removes it in the update', async () => {
    const { executor, plans } = failingExecutor();
    const users = createMongoCollection(collectionContext(contract, executor), 'User');
    const { filter, fields } = await commandOf(users.where({ _id: 'u1' }), plans);
    expect(filter).toMatchObject({
      kind: 'and',
      exprs: [{ field: '_id' }, { field: '_prisma_upsert_inserting', op: '$eq', value: null }],
    });
    expect(fields['_prisma_upsert_inserting']).toMatchObject({ kind: 'fieldRef', path: '$REMOVE' });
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
  ])('%s', async (message, update) => {
    const { executor, plans } = failingExecutor();
    await expect(usersOver(executor).upsert({ create, update })).rejects.toMatchObject({
      code: 'ORM.OPERATION_UNSUPPORTED',
      message: expect.stringContaining(message),
      meta: { method: 'upsert' },
    });
    expect(plans).toEqual([]);
  });

  it.each<[string, readonly string[], Update]>([
    ['loginCount', ['$inc', '$mul'], (u) => [u.loginCount.inc(1), u.loginCount.mul(2)]],
    ['loginCount', ['$inc', '$inc'], (u) => [u.loginCount.inc(1), u.loginCount.inc(2)]],
    ['tags', ['$push', '$push'], (u) => [u.tags.push('a'), u.tags.push('b')]],
  ])('two operations on %s, %s', async (field, operators, update) => {
    const { executor, plans } = failingExecutor();
    await expect(usersOver(executor).upsert({ create, update })).rejects.toMatchObject({
      code: 'ORM.ARGUMENT_INVALID',
      meta: {
        problem: 'repeated-field-operation',
        model: 'User',
        method: 'upsert',
        field,
        operators,
      },
    });
    expect(plans).toEqual([]);
  });
});
