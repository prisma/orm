import { MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import {
  type AnyMongoMigrationOperation,
  MongoAndExpr,
  MongoFieldFilter,
  type MongoMigrationPlanOperation,
} from '@internal/mongo-query-ast/control';
import { collMod, createIndex, setValidation } from '@internal/target-mongo/migration';
import { ObjectId } from 'mongodb';
import { describe, expect, it, vi } from 'vitest';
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

async function validatorOf(collection = 'users'): Promise<unknown> {
  const [info] = await db().listCollections({ name: collection }).toArray();
  return Reflect.get(Reflect.get(info ?? {}, 'options') ?? {}, 'validator');
}

function createUsers(validator: Record<string, unknown>) {
  return db().createCollection('users', { validator });
}

/** The validator change as 8.0.1 wrote it, whose check looks only at the `$jsonSchema`. */
function writtenBy801(properties: Record<string, Record<string, unknown>>) {
  const operation = usersValidatorChange(properties);
  const [check] = operation.postcheck;
  if (check === undefined) throw new Error('Expected a check after the validator change');
  return {
    ...operation,
    postcheck: [
      {
        ...check,
        filter: MongoAndExpr.of([
          MongoFieldFilter.eq('name', 'users'),
          MongoFieldFilter.eq('options.validationLevel', 'strict'),
          MongoFieldFilter.eq('options.validationAction', 'error'),
          MongoFieldFilter.eq('options.validator.$jsonSchema', usersSchema(properties)),
        ]),
      },
    ],
  } satisfies MongoMigrationPlanOperation;
}

function failureOf(result: Awaited<ReturnType<typeof run>>) {
  if (result.ok) throw new Error('Expected the run to stop');
  return result.failure;
}

describe('a validator change of a migration, over a condition somebody added by hand', () => {
  it.each([
    ['whose $jsonSchema is already right', name],
    ['whose $jsonSchema changes', both],
  ])('stops, %s, prints the validator, and changes nothing', async (_name, properties) => {
    const live = { $jsonSchema: usersSchema(name), ...rule };
    await createUsers(live);

    const failure = failureOf(
      await run([usersValidatorChange(properties)], usersContract(properties), migration),
    );

    expect(failure.code).toBe('MIGRATION.PRECHECK_FAILED');
    expect(failure.message).toBe(
      'Operation validator.users.update stopped: it would remove a condition that no operation of it sets from the validator of collection users',
    );
    expect(failure.meta).toMatchObject({
      operationId: 'validator.users.update',
      removedConditions: [
        { operationId: 'validator.users.update', collection: 'users', conditions: ['$expr'] },
      ],
      databaseUnchanged: true,
    });
    const schema = JSON.stringify(usersSchema(name));
    const level = '"validationLevel":"strict","validationAction":"error"';
    expect(failure.why?.split('\n').filter((line) => line.startsWith('db.'))).toEqual([
      `db.runCommand({"collMod":"users","validator":{"$jsonSchema":${schema},"$expr":{"$ne":["$_id",ObjectId("64b000000000000000000001")]}},${level}})`,
      `db.runCommand({"collMod":"users","validator":{"$jsonSchema":${schema}},${level}})`,
    ]);
    expect(failure.why).toContain('removeOtherConditions');
    expect(await validatorOf()).toEqual(live);
  });

  it('stops at a rule added after the run started, before it changes the validator', async () => {
    await createUsers({ $jsonSchema: usersSchema(name) });
    const live = { $jsonSchema: usersSchema(name), ...rule };
    const create = MongoControlAdapterImpl.prototype.createRunnerDependencies;
    const spy = vi
      .spyOn(MongoControlAdapterImpl.prototype, 'createRunnerDependencies')
      .mockImplementation(function (this: MongoControlAdapterImpl, driver) {
        const dependencies = create.call(this, driver);
        return {
          ...dependencies,
          executeDdl: async (command) => {
            await dependencies.executeDdl(command);
            if (command.kind === 'createIndex') {
              await db().command({ collMod: 'users', validator: live });
            }
          },
        };
      });
    try {
      const operations: readonly AnyMongoMigrationOperation[] = [
        createIndex('users', [{ field: 'name', direction: 1 }]),
        usersValidatorChange(both),
      ];
      const failure = failureOf(await run(operations, usersContract(both), migration));

      expect(failure.meta).toMatchObject({
        removedConditions: [{ conditions: ['$expr'] }],
        databaseUnchanged: false,
      });
      expect(failure.why).toContain('operations that already ran are skipped');
      expect(await validatorOf()).toEqual(live);
    } finally {
      spy.mockRestore();
    }
  });

  it.each([
    [
      'collMod',
      () =>
        collMod(
          'users',
          { validator: { $jsonSchema: usersSchema(name) } },
          { removeOtherConditions: true },
        ),
    ],
    [
      'setValidation',
      () => setValidation('users', usersSchema(name), { removeOtherConditions: true }),
    ],
  ])('removes the condition when %s accepts it', async (_factory, operation) => {
    await createUsers({ $jsonSchema: usersSchema(name), ...rule });

    const result = await run([operation()], usersContract(name), migration);

    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(await validatorOf()).toEqual({ $jsonSchema: usersSchema(name) });
  });

  it('keeps going over a condition the operation sets to the same value, and stops when it sets another', async () => {
    const live = { $jsonSchema: usersSchema(name), ...rule };
    await createUsers(live);
    const change = (validator: Record<string, unknown>) => [
      collMod('users', { validator, validationLevel: 'moderate' }),
    ];

    const other = await run(
      change({ $jsonSchema: usersSchema(name), $expr: { $ne: ['$name', ''] } }),
      usersContract(name),
      migration,
    );
    expect(failureOf(other).meta).toMatchObject({ removedConditions: [{ conditions: ['$expr'] }] });

    await run(change(live), usersContract(name), migration);
    const [info] = await db().listCollections({ name: 'users' }).toArray();
    expect(info).toMatchObject({ options: { validator: live, validationLevel: 'moderate' } });
  });

  it('skips a change 8.0.1 wrote whose $jsonSchema is in place, and keeps the condition', async () => {
    const live = { $jsonSchema: usersSchema(name), ...rule };
    await createUsers(live);

    await run([writtenBy801(name)], usersContract(name), migration);

    expect(await validatorOf()).toEqual(live);
  });

  it('stops a change 8.0.1 wrote that would replace the validator', async () => {
    const live = { $jsonSchema: usersSchema(name), ...rule };
    await createUsers(live);

    const failure = failureOf(await run([writtenBy801(both)], usersContract(both), migration));

    expect(failure.meta).toMatchObject({ removedConditions: [{ conditions: ['$expr'] }] });
    expect(await validatorOf()).toEqual(live);
  });

  it("does not offer the option for an extension's migration", async () => {
    await createUsers({ $jsonSchema: usersSchema(name), ...rule });

    const failure = failureOf(
      await run([usersValidatorChange(both)], usersContract(both), {
        ...migration,
        spaceId: 'an-extension',
      }),
    );

    expect(failure.why).not.toContain('removeOtherConditions');
    expect(failure.why).toContain('only be changed by a new version of the extension');
  });

  it('does not stop db update, which prints what it removes', async () => {
    await createUsers({ $jsonSchema: usersSchema(name), ...rule });

    const result = await run([usersValidatorChange(name)], usersContract(name));

    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(await validatorOf()).toEqual({ $jsonSchema: usersSchema(name) });
  });
});
