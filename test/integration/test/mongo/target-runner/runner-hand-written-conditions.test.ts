import { MongoAndExpr, MongoFieldFilter } from '@internal/mongo-query-ast/control';
import { collMod, renameCollection } from '@internal/target-mongo/migration';
import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  usersContract,
  usersSchema,
  usersValidatorChange,
  useUsersDatabase,
} from './runner-users-fixtures';

const { db, run } = useUsersDatabase('runner_hand_written_conditions_test');

const name = { name: { bsonType: 'string' } };
const both = { ...name, plan: { bsonType: 'string' } };
const migration = { dirName: '20270101T0000_add_plan' };
const rule = { $expr: { $ne: ['$_id', new ObjectId('64b000000000000000000001')] } };
const withRule = { $jsonSchema: usersSchema(name), ...rule };

async function validatorOf(collection = 'users'): Promise<unknown> {
  const [info] = await db().listCollections({ name: collection }).toArray();
  return Reflect.get(Reflect.get(info ?? {}, 'options') ?? {}, 'validator');
}

function createUsers(validator: Record<string, unknown>) {
  return db().createCollection('users', {
    validator,
    validationLevel: 'strict',
    validationAction: 'error',
  });
}

/** The validator change as 8.0.1 wrote it, whose check looks only at the `$jsonSchema`. */
function writtenBy801(properties: Record<string, Record<string, unknown>>) {
  const operation = usersValidatorChange(properties);
  return {
    ...operation,
    postcheck: operation.postcheck.map((check) => ({
      ...check,
      filter: MongoAndExpr.of([
        MongoFieldFilter.eq('name', 'users'),
        MongoFieldFilter.eq('options.validationLevel', 'strict'),
        MongoFieldFilter.eq('options.validationAction', 'error'),
        MongoFieldFilter.eq('options.validator.$jsonSchema', usersSchema(properties)),
      ]),
    })),
  };
}

const setsRule = collMod('users', {
  validator: withRule,
  validationLevel: 'strict',
  validationAction: 'error',
});

function failureOf(result: Awaited<ReturnType<typeof run>>) {
  if (result.ok) throw new Error('Expected the run to stop');
  return result.failure;
}

describe('a validator change of a migration, over a condition somebody added by hand', () => {
  it.each([
    ['whose $jsonSchema is already right', usersValidatorChange(name), name],
    ['whose $jsonSchema changes', usersValidatorChange(both), both],
    ['as 8.0.1 wrote it', writtenBy801(both), both],
  ])('stops, %s, and changes nothing', async (_name, operation, properties) => {
    await createUsers(withRule);

    const failure = failureOf(await run([operation], usersContract(properties), migration));

    expect(failure).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      message:
        'Operation validator.users.update of migration 20270101T0000_add_plan stopped: it would remove the condition $expr, which it does not set, from the validator of collection users',
      meta: {
        operationId: 'validator.users.update',
        removedConditions: {
          space: 'app',
          migration: migration.dirName,
          collection: 'users',
          conditions: ['$expr'],
        },
        databaseUnchanged: true,
      },
    });
    expect(failure.why?.split('\n').filter((line) => line.startsWith('db.'))).toEqual([
      'db.runCommand({"collMod":"users","validator":{...db.getCollectionInfos({"name":"users"},{"bsonRegExp":true})[0].options.validator,"$expr":{"$ne":["$_id",ObjectId("64b000000000000000000001")]}}})',
      `db.runCommand({"collMod":"users","validator":{"$jsonSchema":${JSON.stringify(usersSchema(name))}},"validationLevel":"strict","validationAction":"error"})`,
    ]);
    expect(failure.why).toContain(
      'Write beside the $jsonSchema: $expr: { $ne: ["$_id", new ObjectId("64b000000000000000000001")] }',
    );
    expect(failure.why).toContain(
      'A database that has already applied this migration stays without it. Run the line that adds it there, too.',
    );
    expect(await validatorOf()).toEqual(withRule);
  });

  it('skips a change 8.0.1 wrote whose $jsonSchema is in place, and keeps the condition', async () => {
    await createUsers(withRule);

    const result = await run([writtenBy801(name)], usersContract(name), migration);

    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(await validatorOf()).toEqual(withRule);
  });

  it('goes on when the operation sets the same value, and stops when it sets another', async () => {
    await createUsers(withRule);
    const change = (validator: Record<string, unknown>) => [
      collMod('users', { validator, validationLevel: 'strict', validationAction: 'error' }),
    ];
    const other = { $jsonSchema: usersSchema(both), $expr: { $ne: ['$name', ''] } };

    const stopped = failureOf(await run(change(other), usersContract(both), migration));
    expect(stopped.message).toContain(
      'it would remove the condition $expr, which it sets to another value, from the validator',
    );
    expect(stopped.why).toContain('So write both values into a $and in place of its $expr');
    expect(stopped.why).not.toContain('Write beside the $jsonSchema');
    expect(stopped.why).toContain('Set the same validator there by hand');
    expect(stopped.why).not.toContain('Run the line that adds');

    const same = { $jsonSchema: usersSchema(both), ...rule };
    const result = await run(change(same), usersContract(both), migration);
    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(await validatorOf()).toEqual(same);
  });

  it.each([
    ['', [setsRule, usersValidatorChange(both)]],
    [
      ', also in a renamed collection',
      [
        setsRule,
        renameCollection('users', 'people'),
        renameCollection('people', 'users'),
        usersValidatorChange(both),
      ],
    ],
  ])(
    'lets a new database pass a run that sets a condition and later drops it%s',
    async (_name, operations) => {
      await createUsers({ $jsonSchema: usersSchema({}) });

      const result = await run(operations, usersContract(both), migration);

      expect(result.ok, JSON.stringify(result)).toBe(true);
      expect(await validatorOf()).toEqual({ $jsonSchema: usersSchema(both) });
    },
  );

  it.each([
    ['is already done', withRule],
    ['still has to run', { $jsonSchema: usersSchema({}), ...rule }],
  ])(
    'stops at a later operation that drops the condition, when the one that sets it %s',
    async (_name, live) => {
      await createUsers(live);

      const failure = failureOf(
        await run([setsRule, usersValidatorChange(both)], usersContract(both), migration),
      );

      expect(failure.meta).toMatchObject({
        operationId: 'validator.users.update',
        removedConditions: { conditions: ['$expr'] },
      });
      expect(await validatorOf()).toEqual(withRule);
    },
  );

  it("gives no advice to change an extension's migration", async () => {
    await createUsers(withRule);

    const failure = failureOf(
      await run([usersValidatorChange(both)], usersContract(both), {
        ...migration,
        spaceId: 'audit',
      }),
    );

    expect(failure.meta).toMatchObject({ removedConditions: { space: 'audit' } });
    expect(failure.why).not.toContain('migration.ts');
    expect(failure.why).toContain(
      'run the line that removes it, and after the run the line that adds it',
    );
  });

  it("does not advise the line that adds the condition where it would replace the extension's own", async () => {
    await createUsers({ ...withRule, name: 'Ada' });
    const operation = collMod('users', {
      validator: { $jsonSchema: usersSchema(both), $expr: { $ne: ['$name', ''] } },
      validationLevel: 'strict',
      validationAction: 'error',
    });

    const failure = failureOf(
      await run([operation], usersContract(both), { ...migration, spaceId: 'audit' }),
    );

    expect(failure.message).toContain(
      'the conditions $expr, name, of which it sets $expr to another value',
    );
    expect(failure.why).not.toContain('after the run the line that adds');
    expect(failure.why).toContain(
      "The operation sets $expr to another value, and the line that adds them would replace that value. So don't run that line",
    );
  });

  it('does not stop db update', async () => {
    await createUsers(withRule);

    const result = await run([usersValidatorChange(name)], usersContract(name));

    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(await validatorOf()).toEqual({ $jsonSchema: usersSchema(name) });
  });
});
