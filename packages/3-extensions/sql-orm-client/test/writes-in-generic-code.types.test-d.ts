import type { Contract as AnyContract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { expectTypeOf, test } from 'vitest';
import { all, Collection, type CreateInput, type orm } from '../src/exports/index';
import type { Contract } from './fixtures/generated/contract';

/** The type of a value parsed from JSON, such as a request body. */
type Untyped = ReturnType<typeof JSON.parse>;

declare const users: Collection<Contract, 'User'>;
declare const untyped: ReturnType<typeof orm<Untyped>>;
declare const body: Untyped;

type Written = 'create' | 'createAll' | 'createAndCount' | 'upsert';

test('a client whose contract is any writes', () => {
  const model = untyped['public']!['User']!;
  model.create({ id: 1 });
  model.create(body);
  model.createAll([{ id: 1 }]);
  model.createAndCount([{ id: 1 }]);
  model.upsert({ create: { id: 1 }, update: {} });
  model.where({ id: 1 }).updateFirst(body);
  model.where({ id: 1 }).deleteAll();
  model.where({ id: 1 }).deleteAndCount();
});

test('a collection whose contract and model are any writes', () => {
  function seed(collection: Collection<Untyped, Untyped>) {
    collection.create({ id: 1 });
    collection.createAll([{ id: 1 }]);
    collection.createAndCount([{ id: 1 }]);
    collection.where(all()).updateAll(body);
    return collection.where(all()).deleteAll();
  }
  expectTypeOf(seed).toBeFunction();
});

test('a collection class whose contract is any writes', () => {
  class Repository extends Collection<Untyped, 'User'> {
    replace() {
      this.where(all()).deleteAndCount();
      return this.createAll([{ id: 1 }]);
    }
  }
  expectTypeOf<Repository['replace']>().toBeFunction();
});

test('code generic over the contract and the model writes', () => {
  function write<C extends AnyContract<SqlStorage>, Model extends string>(
    collection: Collection<C, Model>,
    row: CreateInput<C, Model>,
    rows: Parameters<Collection<C, Model>['createAndCount']>[0],
  ) {
    collection.create({} as never);
    collection.create(body);
    collection.create(row as never);
    collection.createAll([]);
    collection.createAll([{} as never]);
    collection.createAll([body]);
    collection.createAll(rows);
    collection.createAndCount([]);
    collection.createAndCount([{} as never]);
    collection.createAndCount([body]);
    collection.createAndCount(rows);
    collection.upsert({ create: {} as never, update: {} as never });
    return collection.where(all()).deleteAll();
  }
  expectTypeOf(write).toBeFunction();

  const picked = <C extends AnyContract<SqlStorage>, Model extends string>(
    collection: Pick<Collection<C, Model>, 'createAll' | 'createAndCount'>,
    count: Collection<C, Model>['createAndCount'],
  ) => [collection.createAll([]), collection.createAndCount([]), count([])];
  expectTypeOf(picked).toBeFunction();
});

test('a collection class writes and overrides a write', () => {
  class OneOf<Model extends 'User' | 'Post'> extends Collection<Contract, Model> {
    seed() {
      this.createAll([]);
      this.createAndCount([{} as never]);
      return this.create({} as never);
    }
  }
  expectTypeOf<OneOf<'User'>['seed']>().toBeFunction();

  class Users extends Collection<Contract, 'User'> {
    override async createAndCount(...input: Parameters<typeof users.createAndCount>) {
      return super.createAndCount(...input);
    }
  }
  expectTypeOf<Users['createAndCount']>().toBeFunction();
});

test('a write is passed on, bound, picked and replaced by a double', () => {
  const call = (
    create: typeof users.create,
    createAll: typeof users.createAll,
    createAndCount: typeof users.createAndCount,
    upsert: typeof users.upsert,
  ) => [create(body), createAll([]), createAndCount([]), upsert(body)];
  expectTypeOf(call).toBeFunction();
  users.createAndCount.bind(users)([]);
  users.createAndCount.call(users, []);
  const picked: Pick<typeof users, Written> = users;
  picked.createAll([]);
  picked.createAndCount([]);
  picked.create(body);
  const double: Pick<typeof users, 'createAll' | 'createAndCount'> = {
    createAll: users.createAll,
    createAndCount: async () => 1,
  };
  double.createAndCount([]);
  const narrowed: (rows: []) => Promise<number> = users.createAndCount;
  narrowed([]);
  const member = <T extends { createAndCount: typeof users.createAndCount }>(holder: T) =>
    holder.createAndCount([]);
  member(users);
});
