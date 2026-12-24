import type {
  AnyMongoTypeMaps,
  CollectionName,
  MongoContract,
  MongoContractWithTypeMaps,
  MongoModelsMap,
} from '@internal/mongo-contract';
import type { MongoQueryPlan } from '@internal/mongo-query-ast/execution';
import { expectTypeOf } from 'vitest';
import type { QueryRoot } from '../src/query';
import type { CollectionHandle } from '../src/state-classes';
import type {
  SharedCollectionContract,
  SharedOnlyContract,
} from './fixtures/shared-collection-contract';
import type { TContract } from './fixtures/test-contract';

type PlanRow<P extends MongoQueryPlan> = P extends MongoQueryPlan<infer R> ? R : never;

declare const query: QueryRoot<SharedCollectionContract>;
declare const sharedOnlyQuery: QueryRoot<SharedOnlyContract>;
declare const testQuery: QueryRoot<TContract>;
declare const plainQuery: QueryRoot<MongoContract>;

describe('from()', () => {
  it('has the fields of the model stored in the collection, whatever the roots name', () => {
    const plan = query.from('owners').build();
    expectTypeOf<PlanRow<typeof plan>>().toEqualTypeOf<{
      readonly _id: string;
      readonly name: string;
    }>();
  });

  it('has the fields of the base model on a polymorphic collection', () => {
    expectTypeOf(query.from('tasks')._modelName).toEqualTypeOf<'Task'>();
  });

  it('refuses a misspelt collection, a model name and a root name', () => {
    // @ts-expect-error -- no such collection
    testQuery.from('order');
    // @ts-expect-error -- a model's name
    testQuery.from('Order');
    // @ts-expect-error -- a root's name
    query.from('bugs');
  });

  it('refuses a collection that stores several root models, also in a union of names', () => {
    // @ts-expect-error -- 'animals' stores Cat and Dog
    query.from('animals');
    // @ts-expect-error -- 'animals' stores Cat and Dog
    query.from('animals' as 'animals' | 'owners');
    query.from('tasks' as 'tasks' | 'owners');
  });

  it('takes a name of a type parameter, where the contract shares no collection', () => {
    function starts<K extends 'orders' | 'users'>(name: K) {
      return testQuery.from(name);
    }
    starts('orders');
    function joins<K extends 'orders' | 'users'>(name: K) {
      return testQuery.from('orders').lookup((from) => {
        from(name);
        return from('users')
          .on((local, foreign) => ({ local: local.customerId, foreign: foreign._id }))
          .as('customer');
      });
    }
    joins('users');
  });

  it('leaves the union of all collections to the check at run time', () => {
    query.from('animals' as 'animals' | 'owners' | 'tasks');
  });

  it('refuses a shared collection that is the only one', () => {
    // @ts-expect-error -- 'animals' stores Cat and Dog
    sharedOnlyQuery.from('animals');
  });

  it('takes any string for a plain MongoContract', () => {
    plainQuery.from('anything');
    plainQuery.from('anything' as string);
  });

  it('refuses a name in a function generic over the contract, which takes what from() returns instead', () => {
    function generic<C extends MongoContractWithTypeMaps<MongoContract, AnyMongoTypeMaps>>(
      q: QueryRoot<C>,
      name: CollectionName<C>,
    ) {
      // @ts-expect-error -- whether the contract shares a collection is not known here
      return q.from(name);
    }
    generic(testQuery, 'orders');
    function counts<
      C extends MongoContractWithTypeMaps<MongoContract, AnyMongoTypeMaps>,
      M extends keyof MongoModelsMap<C> & string,
    >(handle: CollectionHandle<C, M>) {
      return handle.count('total').build();
    }
    counts(testQuery.from('orders'));
    counts(query.from('owners'));
  });
});

describe('from() inside lookup()', () => {
  it('refuses what from() refuses', () => {
    query.from('owners').lookup((from) => {
      // @ts-expect-error -- no such collection
      from('owner');
      // @ts-expect-error -- 'animals' stores Cat and Dog
      from('animals');
      return from('tasks')
        .on((local, foreign) => ({ local: local.name, foreign: foreign.title }))
        .as('tasks');
    });
  });

  it('takes any string for a plain MongoContract', () => {
    plainQuery.from('anything').lookup((from) =>
      from('other')
        .on((local, foreign) => ({ local: local.rawPath('_id'), foreign: foreign.rawPath('_id') }))
        .as('joined'),
    );
  });
});
