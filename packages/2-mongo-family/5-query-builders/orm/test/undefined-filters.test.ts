import { runInNewContext } from 'node:vm';
import { AsyncIterableResult } from '@internal/framework-components/runtime';
import {
  type AnyMongoCommand,
  MongoAggLiteral,
  MongoAndExpr,
  MongoExistsExpr,
  MongoExprFilter,
  MongoFieldFilter,
  type MongoFilterExpr,
  MongoOrExpr,
  type MongoQueryExecutor,
  type MongoQueryPlan,
} from '@internal/mongo-query-ast/execution';
import type { MongoValue } from '@internal/mongo-value';
import { MongoParamRef } from '@internal/mongo-value';
import { describe, expect, it } from 'vitest';
import type { Contract } from '../../../1-foundation/mongo-contract/test/fixtures/orm-contract';
import ormContractJson from '../../../1-foundation/mongo-contract/test/fixtures/orm-contract.json';
import { all } from '../src/all';
import { createMongoCollection, type MongoCollection } from '../src/collection';
import { collectionContext } from './collection-context';

const contract = ormContractJson as unknown as Contract;
const missing = undefined as unknown as MongoValue;

/** The contract with User.name stored as `Json`. */
function contractWithJsonName(): Contract {
  const json = structuredClone(ormContractJson) as unknown as {
    domain: {
      namespaces: Record<
        string,
        { models: Record<string, { fields: Record<string, Record<string, unknown>> }> }
      >;
    };
  };
  json.domain.namespaces['unbound']!.models['User']!.fields['name']!['type'] = {
    kind: 'scalar',
    codecId: 'mongo/json@1',
  };
  return json as unknown as Contract;
}

function recordingExecutor(...responses: Array<unknown[] | { affectedRows: number }>) {
  const plans: MongoQueryPlan[] = [];
  let call = 0;
  const executor: MongoQueryExecutor = {
    query<Row>(plan: MongoQueryPlan<Row>): AsyncIterableResult<Row> {
      plans.push(plan as MongoQueryPlan);
      const data = responses[call++] ?? [];
      const rows = Array.isArray(data) ? data : [];
      async function* gen(): AsyncGenerator<Row> {
        for (const row of rows) yield row as Row;
      }
      return new AsyncIterableResult(gen());
    },
    async execute(plan: MongoQueryPlan) {
      plans.push(plan);
      const data = responses[call++] ?? { affectedRows: 0 };
      return Array.isArray(data) ? { affectedRows: 0 } : data;
    },
  };
  return { executor, plans };
}

function setup(
  model: 'User' | 'Task' = 'User',
  ofContract: Contract = contract,
  ...responses: Array<unknown[] | { affectedRows: number }>
) {
  const { executor, plans } = recordingExecutor(...responses);
  const collection = createMongoCollection(collectionContext(ofContract, executor), model);
  return { collection, plans };
}

function users(ofContract: Contract = contract): MongoCollection<Contract, 'User'> {
  return setup('User', ofContract).collection as MongoCollection<Contract, 'User'>;
}

/** The `where` of a JavaScript caller, which the types do not check. */
function untypedWhere(collection: MongoCollection<Contract, 'User'>, filter: unknown) {
  return (collection.where as (filter: unknown) => unknown)(filter);
}

/** The filter of the `$match` stage a read sent. */
function matchOf(plan: MongoQueryPlan | undefined): unknown {
  const command = commandOf(plan);
  if (command.kind !== 'aggregate') throw new Error(`expected a read, got ${command.kind}`);
  const [match] = command.pipeline;
  return match !== undefined && 'filter' in match ? match.filter : undefined;
}

function commandOf(plan: MongoQueryPlan | undefined): AnyMongoCommand {
  if (plan === undefined) throw new Error('no plan was sent');
  return plan.command as AnyMongoCommand;
}

describe('the object form of where', () => {
  it('refuses a field whose value is undefined', () => {
    expect(() => untypedWhere(users(), { email: 'a@b.c', name: undefined })).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: 'Cannot filter User on name: its value is undefined',
        why: 'Leaving the field out would match documents the filter does not name.',
        fix: 'If name is required, check it before the query. If the filter is optional, write .with((q) => name !== undefined && q.where({ name })), which matches more documents when there is no value. To match documents that have no value, pass null.',
        meta: { model: 'User', method: 'where', field: 'name', problem: 'undefined-filter-value' },
      }),
    );
  });

  it('refuses an undefined key of an embedded document', () => {
    expect(() =>
      untypedWhere(users(), { homeAddress: { city: undefined, country: 'US' } }),
    ).toThrow(
      expect.objectContaining({
        message: 'Cannot filter User on homeAddress.city: its value is undefined',
        fix: 'Check homeAddress.city before the query. To match an embedded document that does not have the key, leave the key out; to match one that stores null, pass null.',
        meta: {
          model: 'User',
          method: 'where',
          field: 'homeAddress.city',
          problem: 'undefined-filter-value',
        },
      }),
    );
  });

  it('refuses an undefined field of a value-object class instance', () => {
    class Address {
      city: string | undefined = undefined;
      country = 'US';
    }
    expect(() => untypedWhere(users(), { homeAddress: new Address() })).toThrow(
      expect.objectContaining({
        message: 'Cannot filter User on homeAddress.city: its value is undefined',
      }),
    );
    class FullAddress {
      city = 'Paris';
      country = 'FR';
    }
    expect(() => untypedWhere(users(), { homeAddress: new FullAddress() })).not.toThrow();
  });

  it('refuses an undefined item of a list', () => {
    expect(() => untypedWhere(users(), { tags: ['a', undefined] })).toThrow(
      expect.objectContaining({
        message: 'Cannot filter User on tags: item 1 of the list is undefined',
        meta: {
          model: 'User',
          method: 'where',
          field: 'tags',
          item: 1,
          problem: 'undefined-filter-value',
        },
      }),
    );
  });

  it('refuses an undefined inside a value at a path the contract has no field for', () => {
    expect(() => untypedWhere(users(), { addresses: [{ city: 'NYC', zip: undefined }] })).toThrow(
      expect.objectContaining({
        meta: expect.objectContaining({ field: 'addresses.0.zip' }),
      }),
    );
  });

  it('does not look inside the value of a Json field', () => {
    const filtered = untypedWhere(users(contractWithJsonName()), { name: { nested: undefined } });
    expect(filtered).toBeDefined();
  });

  it.each([
    [undefined, 'undefined', 'undefined-filter-value'],
    [null, 'null', 'not-a-filter'],
    [1, '1', 'not-a-filter'],
    ['', 'an empty string', 'not-a-filter'],
    [[{ name: 'a' }], 'an array', 'not-a-filter'],
    [Promise.resolve({ name: 'a' }), 'a promise', 'not-a-filter'],
    [(user: unknown) => user, 'a function', 'not-a-filter'],
  ])('refuses %o as the filter', (filter, given, problem) => {
    expect(() => untypedWhere(users(), filter)).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: `Cannot filter User: where was given ${given}, not a filter`,
        meta: { model: 'User', method: 'where', problem },
      }),
    );
  });

  it('refuses a Date created in another realm as the filter', () => {
    const foreignDate = runInNewContext('new Date(0)') as Date;
    expect(() => untypedWhere(users(), foreignDate)).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: 'Cannot filter User: where was given a Date, not a filter',
        meta: { model: 'User', method: 'where', problem: 'not-a-filter' },
      }),
    );
  });

  it('refuses a Date whose own constructor is shadowed, without a TypeError', () => {
    const foreignDate = runInNewContext('new Date(0)') as Date;
    Object.defineProperty(foreignDate, 'constructor', { value: undefined });
    expect(() => untypedWhere(users(), foreignDate)).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: 'Cannot filter User: where was given a Date, not a filter',
      }),
    );
  });

  it('keeps the condition of a filter object that claims the Date tag', async () => {
    const { collection, plans } = setup();
    const filter = { name: 'a', [Symbol.toStringTag]: 'Date' };
    await (collection as MongoCollection<Contract, 'User'>).where(filter).first();
    expect(matchOf(plans[0])).toMatchObject({ kind: 'field', field: 'name', op: '$eq' });
  });

  it('keeps null as a value to compare with', async () => {
    const { collection, plans } = setup();
    await (collection as MongoCollection<Contract, 'User'>).where({ homeAddress: null }).first();
    expect(matchOf(plans[0])).toEqual(MongoFieldFilter.eq('homeAddress', null));
  });
});

describe('a filter expression given to where', () => {
  function refusal(filter: MongoFilterExpr) {
    try {
      users().where(filter);
    } catch (error) {
      return error;
    }
    throw new Error('the filter was not refused');
  }

  it.each(['$eq', '$ne', '$gt', '$gte', '$lt', '$lte', '$in', '$regex'])(
    'refuses an undefined operand of %s',
    (op) => {
      expect(refusal(MongoFieldFilter.of('name', op, missing))).toMatchObject({
        code: 'ORM.ARGUMENT_INVALID',
        message: `Cannot compare User.name with ${op}: the value is undefined`,
        why: 'The driver would send undefined as null, and a comparison with null also matches documents that do not have the field.',
        fix: `If the value is required, check it before the query. If the filter is optional, write .with((q) => value !== undefined && q.where(MongoFieldFilter.of('name', '${op}', value))), which matches more documents when there is no value. To compare with no value, pass null.`,
        meta: {
          model: 'User',
          method: 'where',
          field: 'name',
          operator: op,
          problem: 'undefined-comparison-value',
        },
      });
    },
  );

  it('refuses an undefined item of an $in list', () => {
    expect(refusal(MongoFieldFilter.in('name', ['a', missing]))).toMatchObject({
      message: 'Cannot compare User.name with $in: item 1 of the list is undefined',
      meta: { field: 'name', operator: '$in', item: 1, problem: 'undefined-comparison-value' },
    });
  });

  it('refuses an undefined inside an operator document', () => {
    expect(refusal(MongoFieldFilter.of('tags', '$elemMatch', { $eq: missing }))).toMatchObject({
      message: 'Cannot compare User.tags with $elemMatch: the value at $eq is undefined',
    });
  });

  it('refuses an undefined key of an embedded document compared whole', () => {
    expect(
      refusal(MongoFieldFilter.eq('homeAddress', { city: missing, country: 'US' })),
    ).toMatchObject({
      message: 'Cannot compare User.homeAddress with $eq: the value at city is undefined',
    });
  });

  it('refuses an undefined on a path into an embedded document', () => {
    expect(refusal(MongoFieldFilter.eq('homeAddress.city', missing))).toMatchObject({
      message: 'Cannot compare User.homeAddress.city with $eq: the value is undefined',
    });
  });

  it('refuses an undefined value wrapped as a parameter', () => {
    expect(refusal(MongoFieldFilter.eq('name', new MongoParamRef(undefined)))).toMatchObject({
      message: 'Cannot compare User.name with $eq: the value is undefined',
    });
  });

  it('refuses an undefined inside or and and', () => {
    expect(
      refusal(
        MongoOrExpr.of([
          MongoFieldFilter.eq('name', 'a'),
          MongoAndExpr.of([MongoFieldFilter.eq('email', missing)]),
        ]),
      ),
    ).toMatchObject({ meta: expect.objectContaining({ field: 'email' }) });
  });

  it('refuses an undefined literal in $expr', () => {
    expect(refusal(MongoExprFilter.of(MongoAggLiteral.of(missing)))).toMatchObject({
      message: 'Cannot filter User with $expr: the value is undefined',
      meta: { model: 'User', method: 'where', operator: '$expr' },
    });
  });

  it('refuses an undefined inside an object or list literal in $expr', () => {
    expect(
      refusal(MongoExprFilter.of(MongoAggLiteral.of({ a: missing } as unknown as MongoValue))),
    ).toMatchObject({ message: 'Cannot filter User with $expr: the value at a is undefined' });
    expect(refusal(MongoExprFilter.of(MongoAggLiteral.of([1, missing])))).toMatchObject({
      message: 'Cannot filter User with $expr: item 1 of the list is undefined',
      meta: { model: 'User', method: 'where', operator: '$expr', item: 1 },
    });
  });

  it('refuses an undefined wrapped as a parameter inside a list or an operator document', () => {
    expect(refusal(MongoFieldFilter.in('name', ['a', new MongoParamRef(undefined)]))).toMatchObject(
      {
        message: 'Cannot compare User.name with $in: item 1 of the list is undefined',
      },
    );
    expect(
      refusal(MongoFieldFilter.of('tags', '$elemMatch', { $eq: new MongoParamRef(undefined) })),
    ).toMatchObject({
      message: 'Cannot compare User.tags with $elemMatch: the value at $eq is undefined',
    });
  });

  it('refuses an undefined in a field predicate or a logical list inside $not and $elemMatch', () => {
    const json = users(contractWithJsonName());
    expect(() =>
      json.where(MongoFieldFilter.of('name', '$not', { $elemMatch: { city: { $eq: missing } } })),
    ).toThrow(
      expect.objectContaining({
        message:
          'Cannot compare User.name with $not: the value at $elemMatch.city.$eq is undefined',
      }),
    );
    expect(() => json.where(MongoFieldFilter.of('name', '$elemMatch', { city: missing }))).toThrow(
      expect.objectContaining({ meta: expect.objectContaining({ operator: '$elemMatch' }) }),
    );
    expect(() =>
      json.where(
        MongoFieldFilter.of('name', '$elemMatch', {
          $or: [{ city: 'a' }, { zip: { $gt: missing } }],
        }),
      ),
    ).toThrow(
      expect.objectContaining({
        message:
          'Cannot compare User.name with $elemMatch: the value at $or.1.zip.$gt is undefined',
      }),
    );
  });

  it('refuses an undefined item of a list compared with a field inside $elemMatch', () => {
    expect(() =>
      users(contractWithJsonName()).where(
        MongoFieldFilter.of('name', '$elemMatch', { city: [missing] }),
      ),
    ).toThrow(
      expect.objectContaining({
        message:
          'Cannot compare User.name with $elemMatch: item 0 of the list at city is undefined',
      }),
    );
  });

  it('keeps a value compared inside $elemMatch opaque', () => {
    const json = users(contractWithJsonName());
    expect(() =>
      json.where(MongoFieldFilter.of('name', '$elemMatch', { $eq: { $key: missing } })),
    ).not.toThrow();
    expect(() =>
      json.where(MongoFieldFilter.of('name', '$elemMatch', { city: { nested: missing } })),
    ).not.toThrow();
  });

  it('does not read a Json value that looks like an operator document as one', () => {
    expect(() =>
      users(contractWithJsonName()).where(MongoFieldFilter.eq('name', { $key: missing })),
    ).not.toThrow();
  });

  it('refuses an undefined in an $elemMatch document inside $all', () => {
    expect(
      refusal(MongoFieldFilter.of('tags', '$all', [{ $elemMatch: { $eq: missing } }])),
    ).toMatchObject({
      message: 'Cannot compare User.tags with $all: the value at 0.$elemMatch.$eq is undefined',
    });
    expect(() =>
      users().where(MongoFieldFilter.of('tags', '$all', [{ $elemMatch: { $eq: 'a' } }])),
    ).not.toThrow();
  });

  it('does not look inside a value compared with a Json field', () => {
    expect(() =>
      users(contractWithJsonName()).where(MongoFieldFilter.eq('name', { nested: missing })),
    ).not.toThrow();
  });

  it('keeps null as a value to compare with', () => {
    expect(() => users().where(MongoFieldFilter.eq('name', null))).not.toThrow();
  });
});

describe('with', () => {
  it.each([undefined, null, false, ''])('returns the collection unchanged for %o', (skipped) => {
    const collection = users();
    expect(collection.with(() => skipped as undefined)).toBe(collection);
  });

  it('returns what the function returns', () => {
    const collection = users();
    const filtered = collection.where({ name: 'a' });
    expect(collection.with(() => filtered)).toBe(filtered);
  });

  it.each([
    [0, '0'],
    [0n, '0'],
    [Number.NaN, 'NaN'],
    [true, 'true'],
    ['a', 'a string'],
  ])('refuses %o', (result, given) => {
    const collection = users();
    expect(() => (collection.with as (fn: () => unknown) => unknown)(() => result)).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: `Cannot apply with to User: its function returned ${given}`,
        meta: { method: 'with', model: 'User', problem: 'with-result-invalid' },
      }),
    );
  });
});

describe('a write whose filter has no condition', () => {
  const update = { name: 'b' };
  const create = { name: 'a', email: 'a@b.c', loginCount: 0, tags: [], homeAddress: null };
  type Write = (collection: MongoCollection<Contract, 'User'>) => Promise<unknown>;
  const writes: ReadonlyArray<readonly [string, Write]> = [
    ['updateFirst', (c) => c.updateFirst(update)],
    ['updateAll', (c) => c.updateAll(update).toArray()],
    ['updateAndCount', (c) => c.updateAndCount(update)],
    ['deleteFirst', (c) => c.deleteFirst()],
    ['deleteAll', (c) => c.deleteAll().toArray()],
    ['deleteAndCount', (c) => c.deleteAndCount()],
    ['upsert', (c) => c.upsert({ create, update })],
  ];

  async function refusalOf(write: Write, collection: MongoCollection<Contract, 'User'>) {
    try {
      await write(collection);
    } catch (error) {
      return error;
    }
    throw new Error('the write was not refused');
  }

  it.each(writes)('%s is refused after where({}) and sends nothing', async (method, write) => {
    const { collection, plans } = setup();
    const error = await refusalOf(
      write,
      (collection as MongoCollection<Contract, 'User'>).where({}),
    );
    expect(error).toMatchObject({
      code: 'ORM.WHERE_MISSING',
      message: `Cannot ${method} User: its filter has no condition`,
      meta: { model: 'User', method },
    });
    expect(plans).toEqual([]);
  });

  it('says to write where(all()) for a bulk write', async () => {
    expect(await refusalOf((c) => c.deleteAndCount(), users())).toMatchObject({
      why: 'deleteAndCount changes every document that matches the filter, and this filter has no conditions.',
      fix: 'Add a where with at least one condition. To change every document on purpose, write where(all()) before deleteAndCount().',
    });
  });

  it.each(writes.filter(([method]) => ['updateFirst', 'deleteFirst', 'upsert'].includes(method)))(
    '%s is refused after where(all()), which names no document',
    async (method, write) => {
      const { collection, plans } = setup();
      const error = await refusalOf(
        write,
        (collection as MongoCollection<Contract, 'User'>).where(all()),
      );
      expect(error).toMatchObject({
        code: 'ORM.WHERE_MISSING',
        message: `Cannot ${method} User: where(all()) names no document`,
        why:
          method === 'upsert'
            ? 'upsert finds the document it updates by the filter, and where(all()) matches every document, so it names none: upsert would update any one document.'
            : `${method} changes the one document its filter names, and where(all()) matches every document, so it names none: the MongoDB ORM takes no orderBy before ${method}, so it would change any document.`,
        fix: `Add a where with a condition that names the document before ${method}(). where(all()) is for the writes that change every document: updateAll, updateAndCount, deleteAll and deleteAndCount.`,
      });
      expect(plans).toEqual([]);
    },
  );

  it.each(writes.filter(([method]) => !['updateFirst', 'deleteFirst', 'upsert'].includes(method)))(
    '%s after where(all()) matches every document',
    async (_method, write) => {
      const { collection, plans } = setup('User', contract, [{ _id: 'id-1' }]);
      await write((collection as MongoCollection<Contract, 'User'>).where(all()));
      const writeCommand = plans
        .map((plan) => commandOf(plan))
        .find((command) => command.kind === 'updateMany' || command.kind === 'deleteMany');
      expect(writeCommand).toMatchObject({ filter: MongoExistsExpr.exists('_id') });
    },
  );

  it('runs after a real condition, also when an empty where follows', async () => {
    const { collection, plans } = setup();
    await (collection as MongoCollection<Contract, 'User'>)
      .where({ name: 'a' })
      .where({})
      .deleteAndCount();
    expect(commandOf(plans[0])).toMatchObject({
      kind: 'deleteMany',
      filter: MongoFieldFilter.eq('name', expect.anything()),
    });
  });

  it('does not count the condition variant() adds', async () => {
    const { collection, plans } = setup('Task');
    const tasks = collection as MongoCollection<Contract, 'Task'>;
    await expect(tasks.variant('bug').deleteAndCount()).rejects.toMatchObject({
      code: 'ORM.WHERE_MISSING',
      why: 'deleteAndCount changes every document that matches the filter, and this filter has no conditions. A variant names a kind of document, and does not count as a condition.',
    });
    await expect(
      tasks.variant('bug').upsert({
        create: { title: 't', assigneeId: 'a', severity: 'low' } as never,
        update: { title: 'u' },
      }),
    ).rejects.toMatchObject({
      code: 'ORM.WHERE_MISSING',
      meta: { model: 'Task', method: 'upsert' },
    });
    expect(plans).toEqual([]);

    await tasks.variant('bug').where(all()).deleteAndCount();
    expect(commandOf(plans[0])).toMatchObject({
      kind: 'deleteMany',
      filter: { kind: 'field', field: 'type', op: '$eq' },
    });
  });

  it('does not count an $and of all() as a condition, nor as where(all())', async () => {
    const { collection, plans } = setup();
    const andOfAll = (collection as MongoCollection<Contract, 'User'>).where(
      MongoAndExpr.of([all(), MongoAndExpr.of([all()])]),
    );
    await expect(andOfAll.deleteFirst()).rejects.toMatchObject({ code: 'ORM.WHERE_MISSING' });
    await expect(andOfAll.deleteAndCount()).rejects.toMatchObject({
      code: 'ORM.WHERE_MISSING',
      fix: 'Add a where with at least one condition. To change every document on purpose, write where(all()) before deleteAndCount().',
    });
    expect(() => andOfAll.deleteAll()).toThrow(
      expect.objectContaining({ code: 'ORM.WHERE_MISSING' }),
    );
    expect(plans).toEqual([]);
  });

  it('does not count an $and of all() from another copy of the package as a condition', async () => {
    const { collection, plans } = setup();
    const foreignAnd = { __prismaMongoFilter__: true, kind: 'and', exprs: [all()] };
    expect(foreignAnd).not.toBeInstanceOf(MongoAndExpr);
    const andOfAll = (collection as MongoCollection<Contract, 'User'>).where(
      foreignAnd as unknown as MongoFilterExpr,
    );
    await expect(andOfAll.deleteFirst()).rejects.toMatchObject({ code: 'ORM.WHERE_MISSING' });
    await expect(andOfAll.updateAndCount({ name: 'b' })).rejects.toMatchObject({
      code: 'ORM.WHERE_MISSING',
    });
    expect(plans).toEqual([]);
  });

  it('says why a variant and where(all()) do not choose a document for updateFirst', async () => {
    const { collection, plans } = setup('Task');
    await expect(
      (collection as MongoCollection<Contract, 'Task'>)
        .variant('bug')
        .where(all())
        .updateFirst({ title: 'u' }),
    ).rejects.toMatchObject({
      code: 'ORM.WHERE_MISSING',
      why: 'updateFirst changes the one document its filter names, and where(all()) matches every document, so it names none: the MongoDB ORM takes no orderBy before updateFirst, so it would change any document. A variant names a kind of document, and does not count as a condition.',
    });
    expect(plans).toEqual([]);
  });

  it('recognises all() by its mark, not by being one object, and not a plain _id $exists', async () => {
    const { collection, plans } = setup();
    const userCollection = collection as MongoCollection<Contract, 'User'>;
    expect(all()).not.toBe(all());
    await userCollection.where(all()).deleteAndCount();
    expect(commandOf(plans[0])).toMatchObject({ kind: 'deleteMany' });
    await expect(userCollection.where(all()).updateFirst({ name: 'b' })).rejects.toMatchObject({
      code: 'ORM.WHERE_MISSING',
    });
    await userCollection.where(MongoExistsExpr.exists('_id')).deleteFirst();
    expect(commandOf(plans[1])).toMatchObject({ kind: 'findOneAndDelete' });
  });

  it('keeps all() a condition that is always true inside or', async () => {
    const { collection, plans } = setup();
    const either = (collection as MongoCollection<Contract, 'User'>).where(
      MongoOrExpr.of([all(), MongoFieldFilter.eq('name', 'a')]),
    );
    await either.first();
    expect(matchOf(plans[0])).toMatchObject({
      kind: 'or',
      exprs: [
        { kind: 'exists', field: '_id', exists: true },
        { kind: 'field', field: 'name', op: '$eq' },
      ],
    });
    await either.deleteFirst();
    expect(commandOf(plans[1])).toMatchObject({ kind: 'findOneAndDelete', filter: { kind: 'or' } });
  });
});
