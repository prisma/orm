import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { describe, expect, it } from 'vitest';
import {
  collMod,
  createCollection,
  dropCollection,
  renameCollection,
  setValidation,
} from '../src/core/migrations/migration-factories';
import {
  conditionsRemovedByRun,
  conditionsRemovedNow,
  removedConditionsFailure,
} from '../src/core/migrations/mongo-removed-conditions';

const $jsonSchema = { bsonType: 'object' };
const rule = { $expr: { $ne: ['$a', 1] } };
const change = collMod('users', { validator: { $jsonSchema } });

const collection = (name: string, validator: Record<string, unknown>) => ({
  name,
  options: { validator, validationLevel: 'strict', validationAction: 'error' },
});

async function found(
  operations: readonly AnyMongoMigrationOperation[],
  collections: readonly Record<string, unknown>[],
  done: readonly AnyMongoMigrationOperation[] = [],
) {
  const removed = await conditionsRemovedByRun(
    operations.map((operation) => ({ operation, migration: 'm', space: 'app' })),
    collections,
    async (operation) => done.includes(operation),
  );
  return removed.map(({ live, conditions }) => [live.collection, ...conditions]);
}

const setsRule = collMod('users', { validator: { $jsonSchema, ...rule } });

describe('removeConditions', () => {
  it.each([
    ['a string', '$expr', 'is not a list of condition names'],
    ['true', true, 'is not a list of condition names'],
    ['a list with another value', ['$expr', 1], 'is not a list of condition names'],
    ['$jsonSchema', ['$jsonSchema'], 'names $jsonSchema'],
  ])('refuses %s', (_name, removeConditions, problem) => {
    const options = { removeConditions: removeConditions as string[] };
    expect(() => collMod('users', { validator: { $jsonSchema } }, options)).toThrow(problem);
    expect(() => setValidation('users', $jsonSchema, options)).toThrow(problem);
  });

  it('takes a name that no validator has to have', () => {
    const operation = collMod('users', { validator: {} }, { removeConditions: ['nosuch'] });
    expect(operation.meta).toEqual({ removeConditions: ['nosuch'] });
  });
});

describe('conditionsRemovedByRun', () => {
  it('names every collection whose conditions the run would remove', async () => {
    expect(
      await found(
        [change, collMod('posts', { validator: {} })],
        [collection('users', { $jsonSchema, ...rule }), collection('posts', { ...rule, a: 1 })],
      ),
    ).toEqual([
      ['users', '$expr'],
      ['posts', '$expr', 'a'],
    ]);
  });

  it('follows a rename, and names the collection as the database has it now', async () => {
    expect(
      await found(
        [renameCollection('members', 'users'), change],
        [collection('members', { $jsonSchema, ...rule })],
      ),
    ).toEqual([['members', '$expr']]);
  });

  it('asks whether an operation is done with the names the collections have at its turn', async () => {
    const listings: unknown[] = [];
    await conditionsRemovedByRun(
      [renameCollection('members', 'users'), change].map((operation) => ({
        operation,
        migration: 'm',
        space: 'app',
      })),
      [collection('members', { $jsonSchema })],
      async (_operation, listing) => {
        listings.push(listing.map(({ name }) => name));
        return false;
      },
    );
    expect(listings).toEqual([['members'], ['users']]);
  });

  it('compares each collection only with the commands for it, and checks each command of an operation', async () => {
    const both = {
      ...setsRule,
      execute: [...setsRule.execute, ...collMod('posts', { validator: { $jsonSchema } }).execute],
    };
    const users = collection('users', { $jsonSchema, ...rule });
    expect(await found([both], [users, collection('posts', { $jsonSchema })])).toEqual([]);
    expect(await found([both], [users, collection('posts', { $jsonSchema, ...rule })])).toEqual([
      ['posts', '$expr'],
    ]);
  });

  it('stops at a condition that removeConditions does not name', async () => {
    expect(
      await found(
        [collMod('users', { validator: { $jsonSchema } }, { removeConditions: ['$expr'] })],
        [collection('users', { $jsonSchema, ...rule, a: 1 })],
      ),
    ).toEqual([['users', 'a']]);
  });

  describe('with two pending changes of one validator', () => {
    const named = (id: string, validator: Record<string, unknown>, removeConditions?: string[]) =>
      collMod('users', { validator }, { id, ...(removeConditions ? { removeConditions } : {}) });
    const both = { $jsonSchema, ...rule, $nor: [{ a: 2 }] };
    const other = { bsonType: 'object', title: 'next' };

    async function stopsAt(
      operations: readonly AnyMongoMigrationOperation[],
      live: Record<string, unknown>,
      done: readonly AnyMongoMigrationOperation[] = [],
    ) {
      const removed = await conditionsRemovedByRun(
        operations.map((operation) => ({ operation, migration: 'm', space: 'app' })),
        [collection('users', live)],
        async (operation) => done.includes(operation),
      );
      return removed.map(({ operation, conditions }) => [operation.id, ...conditions]);
    }

    const m1 = named('m1', { $jsonSchema });
    const m1Keeps = named('m1', { $jsonSchema, ...rule });
    const m2 = named('m2', { $jsonSchema: other });
    const held = { $jsonSchema, ...rule };

    it.each([
      ['names both when neither sets the rule', [m1, m2], held, ['m1', 'm2']],
      ['names the second when only the first sets the rule', [m1Keeps, m2], held, ['m2']],
      [
        'names none when both set the rule',
        [m1Keeps, named('m2', { $jsonSchema: other, ...rule })],
        held,
        [],
      ],
      [
        'names none when the second accepts the removal',
        [m1Keeps, named('m2', { $jsonSchema: other }, ['$expr'])],
        held,
        [],
      ],
      [
        'names none when the first accepts the removal',
        [named('m1', { $jsonSchema }, ['$expr']), m2],
        held,
        [],
      ],
      ['names none when the database does not hold the rule', [m1Keeps, m2], { $jsonSchema }, []],
    ])('%s', async (_name, operations, live, expected) => {
      expect(await stopsAt(operations, live)).toEqual(expected.map((id) => [id, '$expr']));
    });

    it('names the second when the first is done, since somebody may have added the rule by hand', async () => {
      expect(await stopsAt([m1Keeps, m2], held, [m1Keeps])).toEqual([['m2', '$expr']]);
    });

    it('does not take a later change for done while an earlier one is pending', async () => {
      expect(await stopsAt([m1Keeps, m2], held, [m2])).toEqual([['m2', '$expr']]);
    });

    it('does not take a later change for done after a pending change of only the level', async () => {
      const level = collMod('users', { validationLevel: 'moderate' }, { id: 'level' });
      expect(await stopsAt([m1Keeps, level, m2], held, [m1Keeps, m2])).toEqual([['m2', '$expr']]);
    });

    it('follows each condition by itself', async () => {
      const keepsNor = named('m1', { $jsonSchema, $nor: both.$nor }, ['$expr']);
      expect(await stopsAt([keepsNor, m2], both)).toEqual([['m2', '$nor']]);
    });

    it('follows a condition through a rename', async () => {
      const removed = await found(
        [
          collMod('members', { validator: { $jsonSchema, ...rule } }),
          renameCollection('members', 'users'),
          change,
        ],
        [collection('members', { $jsonSchema, ...rule })],
      );
      expect(removed).toEqual([['members', '$expr']]);
    });
  });

  it('prints the lines for mongosh once for each collection, then every operation', async () => {
    const another = { $expr: { $ne: ['$a', 2] } };
    const [first, ...others] = await conditionsRemovedByRun(
      [
        {
          operation: collMod('users', { validator: { $jsonSchema } }),
          migration: 'm1',
          space: 'app',
        },
        { operation: collMod('users', { validator: another }), migration: 'm2', space: 'app' },
      ],
      [collection('users', { $jsonSchema, ...rule })],
      async () => false,
    );
    if (first === undefined) throw new Error('Expected conditions');
    const { why } = removedConditionsFailure([first, ...others], {
      rerun: 'Again.',
      started: false,
    });
    const lines = why?.split('\n') ?? [];
    expect(lines.filter((line) => line.startsWith('db.runCommand('))).toHaveLength(2);
    expect(lines.filter((line) => line.startsWith('- Operation'))).toEqual([
      '- Operation collection.users.collMod of migration m1 would remove the condition $expr.',
      '- Operation collection.users.collMod of migration m2 would remove the condition $expr. It sets $expr to another value. To keep both, write in place of its $expr: "$and": [{"$expr": <its own>}, {"$expr":{"$ne":["$a",1]}}], and name $expr in its removeConditions. After that, nothing stops at a later operation listed here that you leave unchanged, so change each of them.',
    ]);
    expect(lines[0]).toContain('in place of the $expr an operation below sets');
    expect(why).toContain('That does not help this run');
    expect(lines).toContain(
      'To keep it, write into the validator of each of these operations, beside its own $jsonSchema, except a condition that it sets to another value: "$expr":{"$ne":["$a",1]}',
    );
  });

  it('names the collection as a later operation renames it, in the line that adds the rule', async () => {
    const [first] = await conditionsRemovedByRun(
      [change, renameCollection('users', 'members')].map((operation) => ({
        operation,
        migration: 'm',
        space: 'app',
      })),
      [collection('users', { $jsonSchema, ...rule })],
      async () => false,
    );
    if (first === undefined) throw new Error('Expected conditions');
    const { why } = removedConditionsFailure([first], { rerun: 'Again.', started: false });
    const commands = why?.split('\n').filter((line) => line.startsWith('db.runCommand('));
    expect(commands?.map((line) => line.slice(0, 35))).toEqual([
      expect.stringContaining('"collMod":"members"'),
      expect.stringContaining('"collMod":"users"'),
    ]);
  });

  it('says that a reference with $db may have been written in another way', async () => {
    const owner = { $ref: 'files', $id: 'a', $db: 'fs' };
    const [first] = await conditionsRemovedByRun(
      [{ operation: change, migration: 'm', space: 'app' }],
      [collection('users', { $jsonSchema, owner })],
      async () => false,
    );
    if (first === undefined) throw new Error('Expected conditions');
    const { why } = removedConditionsFailure([first], { rerun: 'Again.', started: false });
    expect(why).toContain('correct the line before you use it');
  });

  it('names the collection as a later operation renames it, in the look before each operation', () => {
    const entry = { operation: change, migration: 'm', space: 'app' };
    const later = [renameCollection('users', 'members')];
    const live = [collection('users', { $jsonSchema, ...rule })];
    expect(conditionsRemovedNow(entry, live, { earlier: [], later })).toMatchObject([
      { collection: 'members', live: { collection: 'users' }, conditions: ['$expr'] },
    ]);
  });

  it('follows no other collection that takes the name after a drop', () => {
    const entry = { operation: change, migration: 'm', space: 'app' };
    const later = [
      dropCollection('users'),
      renameCollection('staging', 'users'),
      renameCollection('users', 'people'),
    ];
    const live = [collection('users', { $jsonSchema, ...rule })];
    expect(conditionsRemovedNow(entry, live, { earlier: [], later })).toMatchObject([
      { collection: 'users' },
    ]);
  });

  it('says it of the line that removes a condition too, when another one that stays has the reference', async () => {
    const owner = { $ref: 'files', $id: 'a', $db: 'fs' };
    const [first] = await conditionsRemovedByRun(
      [
        {
          operation: collMod(
            'users',
            { validator: { $jsonSchema } },
            { removeConditions: ['owner'] },
          ),
          migration: 'm',
          space: 'app',
        },
      ],
      [collection('users', { $jsonSchema, owner, ...rule })],
      async () => false,
    );
    if (first === undefined) throw new Error('Expected conditions');
    const { why } = removedConditionsFailure([first], { rerun: 'Again.', started: false });
    const lines = why?.split('\n') ?? [];
    const note = lines.findIndex((line) => line.includes('correct the line before you use it'));
    expect(lines[note - 1]).toContain('"$jsonSchema"');
  });

  it('leaves out what to write when every operation sets a condition of the name itself', async () => {
    const [first] = await conditionsRemovedByRun(
      [
        {
          operation: collMod('users', { validator: { $expr: { $ne: ['$a', 2] } } }),
          migration: 'm',
          space: 'app',
        },
      ],
      [collection('users', { $jsonSchema, ...rule })],
      async () => false,
    );
    if (first === undefined) throw new Error('Expected conditions');
    const { why } = removedConditionsFailure([first], { rerun: 'Again.', started: false });
    expect(why).toContain('To keep both, write in place of its $expr');
    expect(why).not.toContain('beside its own $jsonSchema');
  });

  it.each([
    ['an operation the run skips', 1, [change]],
    [
      'a collection the run drops and creates again',
      0,
      [dropCollection('users'), createCollection('users'), change],
    ],
    ['a condition the operation sets itself', 0, [collMod('users', { validator: rule })]],
    [
      'a condition removeConditions names',
      0,
      [collMod('users', { validator: { $jsonSchema } }, { removeConditions: ['$expr'] })],
    ],
    [
      'an option change that sets no validator',
      0,
      [collMod('users', { validationLevel: 'moderate' })],
    ],
  ])('does not stop at %s', async (_name, skipped, operations) => {
    expect(
      await found(
        operations,
        [collection('users', { $jsonSchema, ...rule })],
        operations.slice(0, skipped),
      ),
    ).toEqual([]);
  });
});
