import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { describe, expect, it } from 'vitest';
import { collMod, renameCollection } from '../src/core/migrations/migration-factories';
import {
  conditionsRemovedByRun,
  conditionsRemovedNow,
  removedConditionsFailure,
} from '../src/core/migrations/mongo-removed-conditions';

const $jsonSchema = { bsonType: 'object' };
const kept = { $expr: { $ne: ['$a', 1] } };
const own = { $expr: { $ne: ['$a', 2] } };
const joined = { $jsonSchema, $and: [own, kept] };

const users = (validator: Record<string, unknown>) => ({ name: 'users', options: { validator } });
const change = (id: string, validator: Record<string, unknown>, removeConditions = {}) =>
  collMod('users', { validator }, { id, removeConditions });
const entryOf = (operation: AnyMongoMigrationOperation) => ({
  operation,
  migration: 'm',
  space: 'app',
});

async function stopsAt(
  operations: readonly AnyMongoMigrationOperation[],
  live: Record<string, unknown>,
) {
  const removed = await conditionsRemovedByRun(
    operations.map(entryOf),
    [users(live)],
    async () => false,
  );
  return removed.map(({ operation, conditions }) => [operation.id, ...conditions]);
}

describe('a condition an operation joins with its own in $and', () => {
  const joins = change('joins', joined);
  const drops = change('drops', { $jsonSchema, ...own });

  it.each([
    ['is kept', [joins], { $jsonSchema, ...kept }, []],
    [
      'is kept in an entry with other conditions',
      [change('joins', { $and: [{ b: 1, ...kept }] })],
      kept,
      [],
    ],
    [
      'is not kept with another value',
      [change('joins', { $jsonSchema, $and: [own, { $expr: { $ne: ['$a', 3] } }] })],
      { $jsonSchema, ...kept },
      [['joins', '$expr']],
    ],
    [
      'is not kept in $or or in a $and inside another condition',
      [change('joins', { $or: [own, kept] }), change('nested', { $nor: [{ $and: [kept] }] })],
      kept,
      [
        ['joins', '$expr'],
        ['nested', '$expr'],
      ],
    ],
    [
      'is followed to a later operation that drops the join',
      [joins, drops],
      { $jsonSchema, ...kept },
      [['drops', '$expr']],
    ],
    [
      'is followed also when the option names it beside the join',
      [change('joins', joined, kept), drops],
      { $jsonSchema, ...kept },
      [['drops', '$expr']],
    ],
    [
      'may go where a later operation names the joined $and',
      [joins, change('drops', { $jsonSchema }, { $and: joined.$and })],
      { $jsonSchema, ...kept },
      [],
    ],
    ['stops a database that has the join already', [drops], joined, [['drops', '$and']]],
  ])('%s', async (_name, operations, live, expected) => {
    expect(await stopsAt(operations, live)).toEqual(expected);
  });

  it.each([
    ['holds every entry', { $and: [{ c: 3 }, { b: 2 }, { a: 1 }] }, []],
    ['holds an entry beside its $and', { $and: [{ b: 2 }], a: 1 }, []],
    ['lacks an entry', { $and: [{ a: 1 }, { c: 3 }] }, [['m', '$and']]],
  ])('keeps a $and of the database when the operation %s', async (_name, validator, expected) => {
    expect(await stopsAt([change('m', validator)], { $and: [{ a: 1 }, { b: 2 }] })).toEqual(
      expected,
    );
  });

  it('is passed over in the look before a later operation, once an earlier one has set it', () => {
    const before = { earlier: [joins], later: [] };
    expect(conditionsRemovedNow(entryOf(drops), [users(joined)], before)).toEqual([]);
    expect(
      conditionsRemovedNow(entryOf(drops), [users(joined)], { earlier: [], later: [] }),
    ).toMatchObject([{ conditions: ['$and'] }]);
  });

  it('is found after a rename', async () => {
    const renamed = collMod('members', { validator: { $jsonSchema } }, { id: 'drops' });
    expect(await stopsAt([joins, renameCollection('users', 'members'), renamed], kept)).toEqual([
      ['drops', '$expr'],
    ]);
  });

  it('is given in the message without the option', async () => {
    const [first] = await conditionsRemovedByRun(
      [entryOf(change('m', own))],
      [users(kept)],
      async () => false,
    );
    if (first === undefined) throw new Error('Expected conditions');
    const { why } = removedConditionsFailure([first], { rerun: 'Again.', started: false });
    expect(why).toContain(
      'It sets $expr to another value. To keep both, write into its validator in place of its $expr: $and: [{ $expr: <its own> }, { $expr: { $ne: ["$a", 1] } }].\n',
    );
    expect(why).not.toContain('nothing stops at a later operation');
  });
});
