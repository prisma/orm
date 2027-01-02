import { castField } from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { Decimal128, Double, Int32, Long, ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { usersContract, usersValidatorChange, useUsersDatabase } from './runner-users-fixtures';

const live = useUsersDatabase('runner_number_casts_test');

const WHOLE_32_BIT = { multipleOf: 1, minimum: -2147483648, maximum: 2147483647 };
const INT = {
  bsonType: ['int', 'long', 'double'],
  anyOf: [{ bsonType: 'int' }, { bsonType: ['long', 'double'], ...WHOLE_32_BIT }],
};
const SCHEMAS: Readonly<Record<string, Record<string, unknown>>> = {
  int: INT,
  long: { bsonType: 'long' },
  decimal: { bsonType: 'decimal' },
  string: { bsonType: 'string' },
};
const NUMBERS = ['int', 'long', 'double'];

const idOf = (index: number) => new ObjectId(index.toString(16).padStart(24, '0'));

async function seed(values: readonly unknown[]): Promise<void> {
  await live.db().createCollection('users');
  await live
    .db()
    .collection('users')
    .insertMany(values.map((age, index) => ({ _id: idOf(index), age })));
}

async function stored(): Promise<unknown[]> {
  const documents = await live
    .db()
    .collection('users')
    .find({}, { sort: { _id: 1 }, promoteValues: false })
    .toArray();
  return documents.map(({ age }) => age);
}

/** Casts `age` and then sets the validator of the new type. */
function cast(via: string, to: string, list = false) {
  const schema = SCHEMAS[to];
  if (schema === undefined) throw new Error(`No validator for ${to}`);
  const age = { age: list ? { bsonType: 'array', items: schema } : schema };
  return live.run(
    [
      castField({ collection: 'users', field: 'age', from: NUMBERS, to, via, list }),
      usersValidatorChange(age),
    ],
    usersContract(age),
  );
}

describe('MongoMigrationRunner, a cast of a field that holds numbers of several BSON types', () => {
  it.each([
    ['int', 'long', 5, Long.fromNumber(5)],
    ['int', 'long', 2147483647, Long.fromNumber(2147483647)],
    ['long', 'int', 5, new Int32(5)],
    ['long', 'decimal', 3_000_000_000, Decimal128.fromString('3000000000')],
    ['long', 'decimal', Number.MAX_SAFE_INTEGER, Decimal128.fromString('9007199254740991')],
    ['long', 'string', 3_000_000_000, '3000000000'],
    ['long', 'string', Number.MAX_SAFE_INTEGER, '9007199254740991'],
    ['double', 'string', 3_000_000_000, '3000000000'],
  ] as const)(
    'via %s to %s: %d becomes the same value from each type',
    async (via, to, number, expected) => {
      const int = number <= 2147483647 ? [new Int32(number)] : [];
      const values = [...int, Long.fromNumber(number), new Double(number)];
      await seed(values);

      const result = await cast(via, to);

      if (!result.ok) throw new Error(`${result.failure.message} ${result.failure.why}`);
      expect((await stored()).map(String)).toEqual(values.map(() => String(expected)));
      const types = await live.db().collection('users').distinct('age');
      expect(types).toHaveLength(1);
      expect(
        await live
          .db()
          .collection('users')
          .countDocuments({ age: { $type: to } }),
      ).toBe(values.length);
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it.each([
    [
      'a fraction',
      new Double(2.5),
      'decimal',
      'holds a value of type double in "age", which the new validator does not allow there',
    ],
    [
      'a number above the range',
      Long.fromNumber(3_000_000_000),
      'decimal',
      'holds a value of type long in "age", which the new validator does not allow there',
    ],
    [
      'NaN',
      new Double(Number.NaN),
      'long',
      'holds a value of type double in "age", which the new validator does not allow there',
    ],
  ])(
    'leaves %s that an Int cannot hold, for the document check to explain',
    async (_case, odd, to, reason) => {
      await seed([new Int32(7), odd]);

      const result = await cast('int', to);

      if (result.ok) throw new Error('Expected the document check to stop the migration');
      expect(result.failure).toMatchObject({
        code: 'MIGRATION.PRECHECK_FAILED',
        why: expect.stringContaining(reason),
      });
      const [changed, left] = await stored();
      expect([String(changed), left]).toEqual(['7', odd]);
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'casts the elements of a list that an Int can hold, and leaves the others',
    async () => {
      const odd = [new Double(2.5), Long.fromNumber(3_000_000_000), new Double(Number.NaN), null];
      await seed([[new Int32(1), new Double(2), Long.fromNumber(3)], [new Double(4), ...odd], odd]);

      const result = await cast('int', 'string', true);

      if (result.ok) throw new Error('Expected the document check to stop the migration');
      expect(result.failure.code).toBe('MIGRATION.PRECHECK_FAILED');
      expect(await stored()).toEqual([['1', '2', '3'], ['4', ...odd], odd]);
    },
    timeouts.spinUpMongoMemoryServer,
  );
});

describe('MongoMigrationRunner, a number that the validator of its field refuses', () => {
  it.each([
    [new Double(2.5), 'holds 2.5 in "age", which is not a whole number'],
    [
      Long.fromNumber(3_000_000_000),
      'in "age", which is a long and too large: the largest long allowed there is 2147483647',
    ],
    [
      new Double(-3_000_000_000),
      'in "age", which is a double and too small: the smallest double allowed there is -2147483648',
    ],
    [
      Decimal128.fromString('5'),
      'holds a value of type decimal in "age", which the new validator does not allow there',
    ],
  ])(
    'says what is wrong with %s',
    async (value, reason) => {
      await seed([value]);

      const result = await live.run(
        [usersValidatorChange({ age: INT })],
        usersContract({ age: INT }),
      );

      if (result.ok) throw new Error('Expected the document check to stop the migration');
      expect(result.failure.why).toContain(reason);
    },
    timeouts.spinUpMongoMemoryServer,
  );
});
