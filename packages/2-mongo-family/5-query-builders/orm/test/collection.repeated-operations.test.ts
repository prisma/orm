import { AsyncIterableResult } from '@internal/framework-components/runtime';
import {
  MongoFieldFilter,
  type MongoQueryExecutor,
  type MongoQueryPlan,
} from '@internal/mongo-query-ast/execution';
import type { StructuredError } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import type { Contract } from '../../../1-foundation/mongo-contract/test/fixtures/orm-contract';
import ormContractJson from '../../../1-foundation/mongo-contract/test/fixtures/orm-contract.json';
import { createMongoCollection } from '../src/collection';
import type { FieldAccessor, FieldOperation } from '../src/field-accessor';
import { collectionContext } from './collection-context';

const contract = ormContractJson as unknown as Contract;

type UpdateCallback = (u: FieldAccessor<Contract, 'User'>) => FieldOperation[];

function users() {
  const plans: MongoQueryPlan[] = [];
  const executor: MongoQueryExecutor = {
    query<Row>(plan: MongoQueryPlan<Row>): AsyncIterableResult<Row> {
      plans.push(plan as MongoQueryPlan);
      async function* rows(): AsyncGenerator<Row> {
        yield { _id: 'id-1' } as Row;
      }
      return new AsyncIterableResult(rows());
    },
    async execute(plan) {
      plans.push(plan as MongoQueryPlan);
      return { affectedRows: 1 };
    },
  };
  const collection = createMongoCollection(collectionContext(contract, executor), 'User').where(
    MongoFieldFilter.eq('email', 'a@b.c'),
  );
  return { collection, plans };
}

const create = { name: 'Ada', email: 'a@b.c', loginCount: 0, tags: [], homeAddress: null };

const methods = {
  updateFirst: ({ collection }, update) => collection.updateFirst(update),
  updateAll: ({ collection }, update) => collection.updateAll(update).toArray(),
  updateAndCount: ({ collection }, update) => collection.updateAndCount(update),
  upsert: ({ collection }, update) => collection.upsert({ create, update }),
} satisfies Record<
  string,
  (target: ReturnType<typeof users>, update: UpdateCallback) => Promise<unknown>
>;

const repeated: readonly {
  readonly name: string;
  readonly update: UpdateCallback;
  readonly field: string;
  readonly operators: readonly string[];
}[] = [
  {
    name: 'the same operator twice',
    update: (u) => [u.name.set('B'), u.loginCount.inc(1), u.loginCount.inc(2)],
    field: 'loginCount',
    operators: ['$inc', '$inc'],
  },
  {
    name: 'two operators',
    update: (u) => [u.tags.push('a'), u.name.set('B'), u.tags.pull('b')],
    field: 'tags',
    operators: ['$push', '$pull'],
  },
  {
    name: 'a property and a path that name one field',
    update: (u) => [u.tags.push('a'), u('tags' as never).push('b' as never)],
    field: 'tags',
    operators: ['$push', '$push'],
  },
];

describe.each(Object.entries(methods))('%s() with a callback', (method, run) => {
  it.each(repeated)('refuses $name before it sends a command', async (example) => {
    const target = users();
    await expect(run(target, example.update)).rejects.toMatchObject({
      code: 'ORM.ARGUMENT_INVALID',
      meta: {
        problem: 'repeated-field-operation',
        model: 'User',
        method,
        field: example.field,
        operators: example.operators,
      },
    });
    expect(target.plans).toEqual([]);
  });

  it('accepts one operation on each of several fields', async () => {
    const target = users();
    await run(target, (u) => [u.name.set('B'), u.loginCount.inc(1), u.tags.push('a')]);
    expect(target.plans.length).toBeGreaterThan(0);
  });
});

describe.each(Object.entries(methods).filter(([method]) => method !== 'upsert'))(
  '%s() with a callback',
  (_method, run) => {
    it('accepts two paths inside one embedded document', async () => {
      const target = users();
      await run(target, (u) => [
        u('homeAddress.city').set('Paris'),
        u('homeAddress.country').set('FR'),
      ]);
      expect(target.plans.length).toBeGreaterThan(0);
    });
  },
);

describe('the advice of a refused callback', () => {
  const methodsButUpsert = ['updateFirst', 'updateAll', 'updateAndCount'] as const;

  const nextActionsOf = async (method: keyof typeof methods, update: UpdateCallback) => {
    const error = await methods[method](users(), update).catch((thrown: unknown) => thrown);
    return (error as StructuredError).nextActions;
  };

  it.each(methodsButUpsert)(
    'names the query builder to add several items with %s()',
    async (method) => {
      const push = await nextActionsOf(method, (u) => [u.tags.push('a'), u.tags.push('b')]);
      const addToSet = await nextActionsOf(method, (u) => [
        u.tags.addToSet('a'),
        u.tags.addToSet('b'),
      ]);
      expect(addToSet).toEqual(push);
      expect(push).toEqual([
        {
          kind: 'user-choice',
          label:
            'To add several items in one atomic command, use the query builder (db.query), whose push and addToSet take { $each: [...] }. It sends names and values as they are stored, so an ObjectId field needs an ObjectId, not its text. "One operation per field" in the MongoDB queries guide of the prisma-8 skill has an example and the other differences. Otherwise send a second update, which is a separate write.',
        },
      ]);
    },
  );

  it.each(methodsButUpsert)('combines other operations into one with %s()', async (method) => {
    expect(await nextActionsOf(method, (u) => [u.loginCount.inc(1), u.loginCount.inc(2)])).toEqual([
      {
        kind: 'user-choice',
        label:
          'Return one operation on loginCount with the combined result, such as inc(3) for inc(1) and inc(2), or set with the whole list. Otherwise send a second update, which is a separate write.',
      },
    ]);
  });

  describe('for an upsert()', () => {
    const updateThenCreate =
      'Update the document first, with findOneAndUpdate of the query builder (db.query). Only if it returned none, call create() with the values of create and of where. Without a unique index on the fields of where, two callers at once can each create a document. "One operation per field" in the MongoDB queries guide of the prisma-8 skill has an example and the differences from the ORM.';

    it('updates and then creates, to add several items', async () => {
      expect(await nextActionsOf('upsert', (u) => [u.tags.push('a'), u.tags.push('b')])).toEqual([
        { kind: 'user-choice', label: updateThenCreate },
      ]);
    });

    it.each<{ readonly name: string; readonly update: UpdateCallback }>([
      { name: 'inc twice', update: (u) => [u.loginCount.inc(1), u.loginCount.inc(2)] },
      { name: 'inc and mul', update: (u) => [u.loginCount.inc(1), u.loginCount.mul(2)] },
    ])('names the combined operation first for $name', async ({ update }) => {
      expect(await nextActionsOf('upsert', update)).toEqual([
        {
          kind: 'user-choice',
          label: `Return one operation on loginCount with the combined result, such as inc(3) for inc(1) and inc(2). If the operations cannot be combined, replace the upsert. ${updateThenCreate}`,
        },
      ]);
    });
  });
});
