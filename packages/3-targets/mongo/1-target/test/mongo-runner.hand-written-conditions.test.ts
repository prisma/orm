import { CollModCommand } from '@internal/mongo-query-ast/control';
import { DBRef, ObjectId } from 'bson';
import { describe, expect, it } from 'vitest';
import { collMod } from '../src/core/migrations/migration-factories';
import { executeFromMigrationDirectory, makeHarness, makeRunPlan } from './mongo-runner-harness';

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
  const STRICTER = 'MongoDB can refuse writes that it lets through now';

  it('names the migration, and the fields the condition has to name', async () => {
    const { message, why } = await stopped({ $jsonSchema, ...condition });

    expect(message).toContain('of migration 20270101T0000_add_plan stopped');
    expect(why).toContain('in the migration.ts of 20270101T0000_add_plan');
    expect(why).toContain(
      'check that it names the fields that the documents have after this migration',
    );
    expect(why).not.toContain(WRITES_REFUSED);
    expect(why).not.toContain(STRICTER);
  });

  it('says that writes can be refused once the migration has changed documents', async () => {
    const rename = {
      id: 'rename',
      label: 'Rename a field',
      operationClass: 'data' as const,
      name: 'rename',
      precheck: [],
      run: [makeRunPlan()],
      postcheck: [],
    };

    const { why } = await stopped({ $jsonSchema, ...condition }, {}, [rename]);

    expect(why).toContain(WRITES_REFUSED);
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
