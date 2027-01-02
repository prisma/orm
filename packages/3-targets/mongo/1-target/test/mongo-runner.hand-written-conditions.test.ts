import { CollModCommand } from '@internal/mongo-query-ast/control';
import { describe, expect, it } from 'vitest';
import { collMod } from '../src/core/migrations/migration-factories';
import { executeFromMigrationDirectory, makeHarness } from './mongo-runner-harness';

const $jsonSchema = { bsonType: 'object' };
const condition = { $expr: { $ne: ['$name', 'root'] } };
const setsValidator = collMod('users', { validator: { $jsonSchema } }, { checkDocuments: false });
const step = (options: ConstructorParameters<typeof CollModCommand>[1]) => ({
  description: 'collMod by hand',
  command: new CollModCommand('users', options),
});

describe('an operation with several collMod steps, over a condition somebody added by hand', () => {
  it.each([
    [
      'the first of which sets no validator',
      step({ changeStreamPreAndPostImages: { enabled: true } }),
    ],
    ['the first of which keeps the condition', step({ validator: { $jsonSchema, ...condition } })],
  ])('stops before the first step, %s', async (_name, first) => {
    const harness = makeHarness();
    harness.inspectionExecutor.collections = [
      { name: 'users', type: 'collection', options: { validator: { $jsonSchema, ...condition } } },
    ];

    const result = await executeFromMigrationDirectory(
      harness,
      [{ ...setsValidator, precheck: [], execute: [first, ...setsValidator.execute] }],
      { dirName: '20270101T0000_by_hand' },
    );

    expect(result).toMatchObject({
      ok: false,
      failure: {
        code: 'MIGRATION.PRECHECK_FAILED',
        meta: { removedConditions: { collection: 'users', conditions: ['$expr'] } },
      },
    });
    expect(harness.ddlCalls).toEqual([]);
  });
});
