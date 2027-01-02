import { CollModCommand } from '@internal/mongo-query-ast/control';
import { DBRef, ObjectId } from 'bson';
import { describe, expect, it } from 'vitest';
import { collMod } from '../src/core/migrations/migration-factories';
import {
  execute,
  executeFromMigrationDirectory,
  makeHarness,
  makeRunPlan,
} from './mongo-runner-harness';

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

describe('a condition with a reference that no check can compare', () => {
  it('does not stop an operation that db update plans', async () => {
    const harness = makeHarness();
    const owner = new DBRef('users', new ObjectId('64b000000000000000000001'), 'other');
    const collection = (validator: Record<string, unknown>) => ({
      name: 'users',
      type: 'collection',
      options: { validator, validationLevel: 'strict', validationAction: 'error' },
    });
    harness.inspectionExecutor.collections = [collection({ $jsonSchema, $nor: [{ owner }] })];
    const executeDdl = harness.deps.executeDdl;
    Object.assign(harness.deps, {
      executeDdl: async (command: Parameters<typeof executeDdl>[0]) => {
        await executeDdl(command);
        harness.inspectionExecutor.collections = [collection({ $jsonSchema })];
      },
    });
    const change = collMod(
      'users',
      { validator: { $jsonSchema }, validationLevel: 'strict', validationAction: 'error' },
      { checkDocuments: false },
    );

    const result = await execute(harness, [{ ...change, precheck: [] }]);

    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(harness.ddlCalls).toEqual(['ddl:collMod:users']);
  });
});

describe('the error of a stop at a condition somebody added by hand', () => {
  async function stopped(
    validator: Record<string, unknown>,
    options: Record<string, unknown> = {},
    before: Parameters<typeof executeFromMigrationDirectory>[1] = [],
  ) {
    const harness = makeHarness();
    harness.inspectionExecutor.collections = [
      { name: 'users', type: 'collection', options: { validator, ...options } },
    ];
    const change = collMod(
      'users',
      { validator: { $jsonSchema }, validationLevel: 'strict', validationAction: 'error' },
      { checkDocuments: false },
    );
    const result = await executeFromMigrationDirectory(
      harness,
      [...before, { ...change, precheck: [] }],
      { dirName: '20270101T0000_add_plan' },
    );
    if (result.ok) throw new Error('Expected the run to stop');
    return result.failure;
  }

  const WRITES_REFUSED = 'MongoDB can refuse every write to these documents';
  const FIELDS = 'check that it names the fields that the documents have after this migration';
  const OTHER_FIELD =
    'If you write it into the migration.ts with another field, also run the line that removes it from this database.';
  const STRICTER = 'MongoDB can refuse writes that it let through before';

  it('names the migration', async () => {
    const { message, why } = await stopped({ $jsonSchema, ...condition });

    expect(message).toContain('of migration 20270101T0000_add_plan stopped');
    expect(why).toContain('in the migration.ts of 20270101T0000_add_plan');
    expect(why).not.toContain(FIELDS);
    expect(why).not.toContain(OTHER_FIELD);
    expect(why).not.toContain(WRITES_REFUSED);
    expect(why).not.toContain(STRICTER);
  });

  const rename = {
    id: 'rename',
    label: 'Rename a field',
    operationClass: 'data' as const,
    name: 'rename',
    precheck: [],
    run: [makeRunPlan()],
    postcheck: [],
  };

  it('says that writes can be refused, and which fields to name, once the migration has changed documents', async () => {
    const { why } = await stopped({ $jsonSchema, ...condition }, {}, [rename]);

    expect(why).toContain(WRITES_REFUSED);
    expect(why).toContain(FIELDS);
    expect(why).toContain(OTHER_FIELD);
  });

  it('does not speak of the migration.ts when the migration cannot set the condition', async () => {
    const owner = new DBRef('users', new ObjectId('64b000000000000000000001'), 'other');

    const { why } = await stopped({ $jsonSchema, $nor: [{ owner }] }, {}, [rename]);

    expect(why).toContain(FIELDS);
    expect(why).not.toContain(OTHER_FIELD);
  });

  it('says what the line does not restore when the validator only warned', async () => {
    const { why } = await stopped({ $jsonSchema, ...condition }, { validationAction: 'warn' });

    expect(why).toContain(
      `The change also sets validationAction from "warn" to "error", and the line doesn't set it back. So afterwards ${STRICTER}`,
    );
  });

  it('comes also when the condition holds a reference that no check can compare', async () => {
    const owner = new DBRef('users', new ObjectId('64b000000000000000000001'), 'other');

    const { code, why } = await stopped(
      { $jsonSchema, $nor: [{ owner }] },
      { validationLevel: 'strict', validationAction: 'error' },
    );

    expect(code).toBe('MIGRATION.PRECHECK_FAILED');
    expect(why).toContain('run the line that removes it, and after the run the line that adds it');
    expect(why).toContain("can't compare a reference with $db");
    expect(why).not.toContain('Write beside the $jsonSchema');
  });
});
