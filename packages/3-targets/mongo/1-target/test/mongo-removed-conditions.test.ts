import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { describe, expect, it } from 'vitest';
import {
  collMod,
  createCollection,
  dropCollection,
  renameCollection,
} from '../src/core/migrations/migration-factories';
import { conditionsRemovedByRun } from '../src/core/migrations/mongo-removed-conditions';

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

  it('stops at a condition an earlier operation sets to another value', async () => {
    const live = collection('users', { $jsonSchema, $expr: { $ne: ['$a', 2] } });
    expect(await found([setsRule, change], [live], [setsRule])).toEqual([['users', '$expr']]);
  });

  it.each([
    ['an operation the run skips', 1, [change]],
    ['a condition an earlier operation of the run set, which is done', 1, [setsRule, change]],
    [
      'a condition an earlier operation set before a rename that is done too',
      2,
      [
        createCollection('members', { validator: { $jsonSchema, ...rule } }),
        renameCollection('members', 'users'),
        change,
      ],
    ],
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
