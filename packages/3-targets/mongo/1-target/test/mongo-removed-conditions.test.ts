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
    operations.map((operation) => ({ operation, migration: 'm', ofExtension: false })),
    collections,
    async (operation) => done.includes(operation),
  );
  return removed.map(({ live, conditions }) => [live.collection, ...conditions]);
}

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

  it.each([
    ['an operation the run skips', [change], [change]],
    [
      'a collection the run drops and creates again',
      [dropCollection('users'), createCollection('users'), change],
      [],
    ],
    ['a condition the operation sets itself', [collMod('users', { validator: rule })], []],
    [
      'an operation that accepts the removal',
      [collMod('users', { validator: { $jsonSchema } }, { removeOtherConditions: true })],
      [],
    ],
    [
      'an operation after one that already replaces the validator',
      [
        collMod('users', { validator: { $jsonSchema } }, { removeOtherConditions: true }),
        collMod('users', { validator: { $jsonSchema: { bsonType: 'object', title: 'next' } } }),
      ],
      [],
    ],
    [
      'an option change that sets no validator',
      [collMod('users', { validationLevel: 'moderate' })],
      [],
    ],
  ])('does not stop at %s', async (_name, operations, done) => {
    expect(await found(operations, [collection('users', { $jsonSchema, ...rule })], done)).toEqual(
      [],
    );
  });
});
