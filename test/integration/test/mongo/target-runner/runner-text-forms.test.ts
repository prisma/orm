import { mongoDuration, mongoTime } from '@internal/target-mongo/data-types';
import { timeouts } from '@repo/test-utils';
import { Double, Int32, Long } from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  usersContract,
  usersSchema,
  usersValidatorChange,
  useUsersDatabase,
} from './runner-users-fixtures';

const live = useUsersDatabase('runner_text_forms_test');

const TIME = { bsonType: 'string', pattern: mongoTime.mongo.textForm?.pattern };
const TIME_OR_NULL = { ...TIME, bsonType: ['null', 'string'] };
const DURATION = { bsonType: 'string', pattern: mongoDuration.mongo.textForm?.pattern };
const INT = {
  bsonType: ['int', 'long', 'double'],
  anyOf: [
    { bsonType: 'int' },
    { bsonType: ['long', 'double'], multipleOf: 1, minimum: -2147483648, maximum: 2147483647 },
  ],
};
const list = (items: Record<string, unknown>) => ({ bsonType: 'array', items });
const object = (properties: Record<string, unknown>) => ({
  bsonType: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

const notATimeMessage = (named: string) =>
  `holds a text in ${named} that is not in the form that the field requires (a correct one looks like "09:30:00.000")`;

/** Applies the validator of a field `value` over a document that holds `stored` there. */
async function explain(schema: Record<string, unknown>, stored: unknown) {
  await live.db().createCollection('users');
  await live.db().collection('users').insertOne({ value: stored });
  const result = await live.run(
    [usersValidatorChange({ value: schema })],
    usersContract({ value: schema }),
  );
  if (result.ok) throw new Error('Expected the document check to stop the migration');
  expect(result.failure.code).toBe('MIGRATION.PRECHECK_FAILED');
  return /That document (.*?)\. Find them all with /.exec(result.failure.why ?? '')?.[1];
}

describe('MongoMigrationRunner, a text that is not in the form its field stores', () => {
  it.each<[string, Record<string, unknown>, unknown, string]>([
    ['a field', TIME, '09:30', notATimeMessage('"value"')],
    ['a final line break', TIME, '09:30:00.000\n', notATimeMessage('"value"')],
    ['a nullable field', TIME_OR_NULL, 'half past nine', notATimeMessage('"value"')],
    [
      'a duration',
      DURATION,
      '90 minutes',
      'holds a text in "value" that is not in the form that the field requires (a correct one looks like "PT1H30M")',
    ],
    [
      'a list, named once for all its elements',
      list(TIME),
      ['10:00:00.000', '09:30', '9:30'],
      notATimeMessage('an element of the list "value"'),
    ],
    [
      'a list with nullable elements',
      list(TIME_OR_NULL),
      [null, '09:30'],
      notATimeMessage('an element of the list "value"'),
    ],
    ['a value object', object({ at: TIME }), { at: '09:30' }, notATimeMessage('"value.at"')],
    [
      'a list in a value object',
      object({ at: list(TIME) }),
      { at: ['09:30'] },
      notATimeMessage('an element of the list "value.at"'),
    ],
    [
      'a list of value objects',
      list(object({ at: TIME })),
      [{ at: '10:00:00.000' }, { at: '09:30' }],
      notATimeMessage('"at" in an element of the list "value"'),
    ],
    [
      'a pattern that no data type declares',
      { bsonType: 'string', pattern: '^[A-Z]{3}$' },
      'prg',
      'holds a text in "value" that is not in the form that the new validator requires there',
    ],
  ])(
    'is explained in %s',
    async (_case, schema, stored, reason) => {
      expect(await explain(schema, stored)).toBe(reason);
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'gets no reason from a pattern that only MongoDB can read',
    async () => {
      const schema = { bsonType: 'string', pattern: '\\A[A-Z]{3}\\z' };
      expect(await explain(schema, 'prg')).toBeUndefined();
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'leaves the validator as it was, and applies it once the documents that the query finds are rewritten',
    async () => {
      const before = { value: { bsonType: 'string' } };
      const users = await live.db().createCollection('users', {
        validator: { $jsonSchema: usersSchema(before) },
      });
      await users.insertMany([{ value: '09:30' }, { value: '10:00:00.000' }]);
      const change = () =>
        live.run([usersValidatorChange({ value: TIME })], usersContract({ value: TIME }));

      const stopped = await change();
      const [info] = await live.db().listCollections({ name: 'users' }).toArray();
      const validator = { $jsonSchema: usersSchema({ value: TIME }) };
      const found = await users.find({ $nor: [validator] }).toArray();
      await users.updateMany({ $nor: [validator] }, [
        { $set: { value: { $concat: ['$value', ':00.000'] } } },
      ]);
      const applied = await change();

      expect({
        stopped: stopped.ok,
        validator: info && 'options' in info ? info.options?.['validator'] : undefined,
        found: found.map(({ value }) => value),
        applied: applied.ok,
      }).toEqual({
        stopped: false,
        validator: { $jsonSchema: usersSchema(before) },
        found: ['09:30'],
        applied: true,
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );
});

describe('MongoMigrationRunner, a document that is too long to explain', () => {
  const numbers = () => Array.from({ length: 1_000_000 }, () => 1);

  it.each<[string, Record<string, unknown>, () => unknown]>([
    ['a list', list(TIME), numbers],
    ['a list in a value object', object({ at: list(TIME) }), () => ({ at: numbers() })],
  ])(
    'is still named, with the query that finds it, for %s',
    async (_case, schema, stored) => {
      const users = await live.db().createCollection('users');
      const { insertedId } = await users.insertOne({ value: stored() });

      const result = await live.run(
        [usersValidatorChange({ value: schema })],
        usersContract({ value: schema }),
      );

      if (result.ok) throw new Error('Expected the document check to stop the migration');
      const query = `db.getCollection("users").find(${JSON.stringify({ $nor: [{ $jsonSchema: usersSchema({ value: schema }) }] })})`;
      expect(result.failure).toMatchObject({
        code: 'MIGRATION.PRECHECK_FAILED',
        meta: { documentsFailingValidator: { documents: 1, query } },
      });
      expect(result.failure.why).toContain(
        `It has _id ObjectId("${insertedId.toHexString()}"). Find them all with ${query} in mongosh.`,
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'is not said to lack a field that the change makes required, because nothing of it was read',
    async () => {
      const text = { bsonType: 'string' };
      const before = { ...usersSchema({ name: text, value: list(INT) }), required: ['_id'] };
      await live.db().createCollection('users', { validator: { $jsonSchema: before } });
      await live.db().collection('users').insertOne({ name: 'Ada', value: numbers() });
      const after = { name: text, value: list(TIME) };

      const result = await live.run([usersValidatorChange(after)], usersContract(after));

      if (result.ok) throw new Error('Expected the document check to stop the migration');
      expect(result.failure.why).toMatch(/^It has _id ObjectId\("[0-9a-f]{24}"\)\. Find them all/);
    },
    timeouts.spinUpMongoMemoryServer,
  );
});

describe('MongoMigrationRunner, a list with an element that its validator refuses', () => {
  const inList = 'an element of the list "value"';

  it.each<[string, Record<string, unknown>, unknown, string]>([
    [
      'a fraction',
      list(INT),
      [1, new Double(2.5)],
      `holds 2.5 in ${inList}, which is not a whole number`,
    ],
    [
      'a number of another size beside a text',
      list(INT),
      [new Int32(1), Long.fromNumber(3_000_000_000), 'x'],
      `holds 3000000000 in ${inList}, which is a long and too large: the largest long allowed there is 2147483647 and holds a value of type string in ${inList}, which the new validator does not allow there`,
    ],
    [
      'null',
      list({ bsonType: 'string' }),
      ['a', null],
      `holds a value of type null in ${inList}, which the new validator does not allow there`,
    ],
    [
      'a value that is no member of the enum',
      list({ bsonType: 'string', enum: ['a'] }),
      ['a', 'b'],
      `holds "b" in ${inList}, a value the new validator does not allow there`,
    ],
  ])(
    'explains %s',
    async (_case, schema, stored, reason) => {
      expect(await explain(schema, stored)).toBe(reason);
    },
    timeouts.spinUpMongoMemoryServer,
  );
});
