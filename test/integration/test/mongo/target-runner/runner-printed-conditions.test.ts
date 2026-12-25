import * as bson from '@internal/mongo/bson';
import { collMod } from '@internal/target-mongo/migration';
import { describe, expect, it } from 'vitest';
import { usersContract, usersSchema, useUsersDatabase } from './runner-users-fixtures';

const { db, migrate } = useUsersDatabase('runner_printed_conditions_test');

const name = { name: { bsonType: 'string' } };
const { BSONRegExp, BSONSymbol, Binary, Code, Decimal128, Double, Long, MaxKey, MinKey } = bson;

function change(removeConditions?: Record<string, unknown>) {
  const operation = collMod(
    'users',
    {
      validator: { $jsonSchema: usersSchema(name) },
      validationLevel: 'strict',
      validationAction: 'error',
    },
    removeConditions === undefined ? {} : { removeConditions },
  );
  return {
    dirName: '20270101T0000_change',
    operations: [operation],
    contract: usersContract(name),
  };
}

/** Evaluates the option as a `migration.ts` does that imports the classes the message names. */
function pasted(why: string | undefined): Record<string, unknown> {
  const option = / removeConditions: (\{.*\})$/m.exec(why ?? '')?.[1];
  if (option === undefined) throw new Error(`No option in:\n${why}`);
  return new Function(...Object.keys(bson), `return (${option});`)(...Object.values(bson));
}

describe('the option removeConditions as the stopped run prints it', () => {
  it.each([
    ['a Long outside the safe range', Long.fromString('9223372036854775807')],
    ['a Decimal128', new Decimal128('1.10')],
    ['a Double', new Double(1.5)],
    ['NaN', Number.NaN],
    ['an ObjectId', new bson.ObjectId('64b000000000000000000001')],
    ['a date', new Date('2020-01-01T00:00:00.123Z')],
    ['a date before the year 0', new Date(-99999999999999)],
    ['a binary', new Binary(new Uint8Array([0, 1, 255]), 0)],
    ['a binary of a subtype of its own', new Binary(new Uint8Array([1, 2]), 128)],
    ['a UUID', new bson.UUID('3f2a8c1e-4b5d-4e6f-8a9b-0c1d2e3f4a5b')],
    ['a Timestamp', new bson.Timestamp({ t: 1700000000, i: 4294967295 })],
    ['a Code', new Code('function () { return "a\\n"; }')],
    ['a regular expression', new BSONRegExp('^a/"  b', 'ix')],
    ['a symbol', new BSONSymbol('a')],
    ['MinKey', new MinKey()],
    ['MaxKey', new MaxKey()],
    ['text with a quote and a line separator', 'a\'"\u2028b'],
    ['an empty list', { $literal: [] }],
    ['an empty document', { $literal: {} }],
  ])('accepts %s', async (_name, value) => {
    await db().createCollection('users', {
      validator: { $jsonSchema: usersSchema(name), $expr: { $ne: ['$name', value] } },
      validationLevel: 'strict',
      validationAction: 'error',
    });

    const stopped = await migrate([change()]);
    if (stopped.ok) throw new Error('Expected the run to stop');
    const accepted = await migrate([change(pasted(stopped.failure.why))]);

    expect(accepted.ok, `${stopped.failure.why}\n${JSON.stringify(accepted)}`).toBe(true);
    const [info] = await db().listCollections({ name: 'users' }).toArray();
    expect(info).toMatchObject({ options: { validator: { $jsonSchema: usersSchema(name) } } });
    expect(Reflect.get(info ?? {}, 'options').validator).not.toHaveProperty('$expr');
  });
});
