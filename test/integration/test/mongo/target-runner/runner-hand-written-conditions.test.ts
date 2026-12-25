import { MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import {
  type AnyMongoMigrationOperation,
  MongoAndExpr,
  MongoFieldFilter,
  type MongoMigrationPlanOperation,
} from '@internal/mongo-query-ast/control';
import { collMod, createIndex, setValidation } from '@internal/target-mongo/migration';
import { BSONRegExp, ObjectId } from 'mongodb';
import { describe, expect, it, vi } from 'vitest';
import {
  usersContract,
  usersSchema,
  usersValidatorChange,
  useUsersDatabase,
} from './runner-users-fixtures';

const { db, run, migrate } = useUsersDatabase('runner_hand_written_conditions_test');

const name = { name: { bsonType: 'string' } };
const both = { ...name, plan: { bsonType: 'string' } };
const migration = { dirName: '20270101T0000_add_plan' };
const rule = { $expr: { $ne: ['$_id', new ObjectId('64b000000000000000000001')] } };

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
      'Operation validator.users.update stopped: it would remove the condition $expr, which it does not set, from the validator of collection users',
    );
    expect(failure.meta).toMatchObject({
      operationId: 'validator.users.update',
      removedConditions: [
        {
          space: 'app',
          migration: migration.dirName,
          operationId: 'validator.users.update',
          collection: 'users',
          conditions: ['$expr'],
        },
      ],
      databaseUnchanged: true,
    });
    const schema = JSON.stringify(usersSchema(name));
    const level = '"validationLevel":"strict","validationAction":"error"';
    expect(failure.why?.split('\n').filter((line) => line.startsWith('db.'))).toEqual([
      'db.runCommand({"collMod":"users","validator":{...db.getCollectionInfos({"name":"users"})[0].options.validator,"$expr":{"$ne":["$_id",ObjectId("64b000000000000000000001")]}}})',
      `db.runCommand({"collMod":"users","validator":{"$jsonSchema":${schema}},${level}})`,
    ]);
    expect(failure.why).toContain(
      'removeConditions: { $expr: { $ne: ["$_id", new ObjectId("64b000000000000000000001")] } }',
    );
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
          { removeConditions: rule },
        ),
    ],
    ['setValidation', () => setValidation('users', usersSchema(name), { removeConditions: rule })],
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

    const same = await run(change(live), usersContract(name), migration);
    if (!same.ok) expect(same.failure.code).toBe('MIGRATION.SCHEMA_VERIFY_FAILED');
    const [info] = await db().listCollections({ name: 'users' }).toArray();
    expect(info).toMatchObject({ options: { validator: live, validationLevel: 'moderate' } });
  });

  it('skips a change 8.0.1 wrote whose $jsonSchema is in place, and keeps the condition', async () => {
    const live = { $jsonSchema: usersSchema(name), ...rule };
    await createUsers(live);

    const result = await migrate([
      { ...migration, operations: [writtenBy801(name)], contract: usersContract(name) },
    ]);

    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(await validatorOf()).toEqual(live);
  });

  it('stops a change 8.0.1 wrote that would replace the validator', async () => {
    const live = { $jsonSchema: usersSchema(name), ...rule };
    await createUsers(live);

    const failure = failureOf(await run([writtenBy801(both)], usersContract(both), migration));

    expect(failure.meta).toMatchObject({ removedConditions: [{ conditions: ['$expr'] }] });
    expect(await validatorOf()).toEqual(live);
  });

  const setsRule = collMod('users', {
    validator: { $jsonSchema: usersSchema(name), ...rule },
    validationLevel: 'strict',
    validationAction: 'error',
  });

  it('lets a run drop a condition that an earlier operation of it sets, on a new database', async () => {
    await createUsers({ $jsonSchema: usersSchema({}) });

    const result = await migrate([
      {
        ...migration,
        operations: [setsRule, usersValidatorChange(both)],
        contract: usersContract(both),
      },
    ]);

    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(await validatorOf()).toEqual({ $jsonSchema: usersSchema(both) });
  });

  it('lets a run name a condition with the value an earlier operation of it sets, on a new database', async () => {
    await createUsers({ $jsonSchema: usersSchema({}) });
    const accepts = collMod(
      'users',
      { validator: { $jsonSchema: usersSchema(both) }, validationLevel: 'strict' },
      { id: 'accepts', removeConditions: rule },
    );

    const result = await migrate([
      { ...migration, operations: [setsRule, accepts], contract: usersContract(both) },
    ]);

    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(await validatorOf()).toEqual({ $jsonSchema: usersSchema(both) });
  });

  it.each([
    ['an ObjectId', rule, { $expr: { $ne: ['$_id', new ObjectId('64b000000000000000000002')] } }],
    [
      'a regular expression with an option',
      { name: new BSONRegExp('^a  b', 'ix') },
      { name: new BSONRegExp('^a  b', 'i') },
    ],
    ['its keys in one order', { name: { $gt: 'a', $lt: 'c' } }, { name: { $lt: 'c', $gt: 'a' } }],
    ['an empty document', { name: { $ne: {} } }, { name: { $ne: [] } }],
    [
      'a pattern with $regex and $options',
      { name: { $regex: '^a', $options: 'x' } },
      { name: new BSONRegExp('^a', 'x') },
    ],
  ])('accepts only the value it names, with %s', async (_name, named, other) => {
    const accepts = collMod(
      'users',
      {
        validator: { $jsonSchema: usersSchema(name) },
        validationLevel: 'strict',
        validationAction: 'error',
      },
      { removeConditions: named },
    );
    const change = { ...migration, operations: [accepts], contract: usersContract(name) };
    await createUsers({ $jsonSchema: usersSchema(name), ...other });
    const before = await validatorOf();

    const stopped = await migrate([change]);

    if (stopped.ok) throw new Error('Expected the run to stop');
    expect(stopped.failure.why).toContain('with another value than this database holds');
    expect(await validatorOf()).toEqual(before);

    await db().command({
      collMod: 'users',
      validator: { $jsonSchema: usersSchema(name), ...named },
    });
    const accepted = await migrate([change]);
    expect(accepted.ok, JSON.stringify(accepted)).toBe(true);
    expect(await validatorOf()).toEqual({ $jsonSchema: usersSchema(name) });
  });

  it('stops at a later operation when an earlier one, already done, sets the condition the database holds', async () => {
    const live = { $jsonSchema: usersSchema(name), ...rule };
    await createUsers(live);

    const result = await migrate([
      {
        ...migration,
        operations: [setsRule, usersValidatorChange(both)],
        contract: usersContract(both),
      },
    ]);

    if (result.ok) throw new Error('Expected the run to stop');
    expect(result.failure.meta).toMatchObject({
      databaseUnchanged: true,
      removedConditions: [{ operationId: 'validator.users.update', conditions: ['$expr'] }],
    });
    expect(await validatorOf()).toEqual(live);
  });

  it('judges a change 8.0.1 wrote that goes back to the present $jsonSchema after another change', async () => {
    const live = { $jsonSchema: usersSchema(name), ...rule };
    await createUsers(live);
    const keeps = collMod(
      'users',
      { validator: { $jsonSchema: usersSchema(both), ...rule } },
      { id: 'keeps' },
    );

    const result = await migrate([
      { ...migration, operations: [keeps, writtenBy801(name)], contract: usersContract(name) },
    ]);

    if (result.ok) throw new Error('Expected the run to stop');
    expect(result.failure.meta).toMatchObject({
      removedConditions: [{ operationId: 'validator.users.update', conditions: ['$expr'] }],
    });
    expect(await validatorOf()).toEqual(live);
  });

  it.each([
    ['holds the condition', { $jsonSchema: usersSchema(name), ...rule }],
    ['does not hold it', { $jsonSchema: usersSchema(name) }],
  ])(
    'keeps both conditions when the operation joins them, on a database that %s',
    async (_name, live) => {
      await createUsers(live);
      const joined = {
        $jsonSchema: usersSchema(both),
        $and: [{ $expr: { $ne: ['$name', 'root'] } }, rule],
      };
      const operation = collMod(
        'users',
        { validator: joined, validationLevel: 'strict', validationAction: 'error' },
        { checkDocuments: true },
      );

      const result = await migrate([
        { ...migration, operations: [operation], contract: usersContract(both) },
      ]);

      expect(result.ok, JSON.stringify(result)).toBe(true);
      expect(await validatorOf()).toEqual(joined);
    },
  );

  const joined = {
    $jsonSchema: usersSchema(name),
    $and: [{ $expr: { $ne: ['$name', 'root'] } }, rule],
  };
  const joins = collMod(
    'users',
    { validator: joined, validationLevel: 'strict', validationAction: 'error' },
    { id: 'joins' },
  );

  it('stops at a later operation that drops the join, on a database that holds the condition', async () => {
    const live = { $jsonSchema: usersSchema(name), ...rule };
    await createUsers(live);

    const result = await migrate([
      {
        ...migration,
        operations: [joins, usersValidatorChange(both)],
        contract: usersContract(both),
      },
    ]);

    if (result.ok) throw new Error('Expected the run to stop');
    expect(result.failure.meta).toMatchObject({
      databaseUnchanged: true,
      removedConditions: [{ operationId: 'validator.users.update', conditions: ['$expr'] }],
    });
    expect(await validatorOf()).toEqual(live);
  });

  it('passes a history that joins two conditions and later drops them, on a new database', async () => {
    await createUsers({ $jsonSchema: usersSchema({}) });

    const result = await migrate([
      {
        ...migration,
        operations: [joins, usersValidatorChange(both)],
        contract: usersContract(both),
      },
    ]);

    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(await validatorOf()).toEqual({ $jsonSchema: usersSchema(both) });
  });

  it('looks at every collection an operation sets a validator of', async () => {
    await createUsers({ $jsonSchema: usersSchema(name), ...rule });
    await db().createCollection('posts', { validator: rule });
    const first = collMod('users', { validator: { $jsonSchema: usersSchema(name), ...rule } });
    const operation = {
      ...first,
      postcheck: [],
      execute: [...first.execute, ...collMod('posts', { validator: {} }).execute],
    };

    const failure = failureOf(await run([operation], usersContract(name), migration));

    expect(failure.meta).toMatchObject({
      removedConditions: [{ collection: 'posts', conditions: ['$expr'] }],
    });
    expect(await validatorOf('posts')).toEqual(rule);
  });

  it('names a condition that a check cannot compare', async () => {
    const owner = { $ref: 'users', $id: new ObjectId('64b000000000000000000001'), $db: 'crm' };
    await createUsers({ $jsonSchema: usersSchema(name), owner });
    const change = {
      operations: [usersValidatorChange(both)],
      contract: usersContract(both),
      ...migration,
    };

    for (const result of [
      await migrate([change]),
      await run(change.operations, change.contract, migration),
    ]) {
      if (result.ok) throw new Error('Expected the run to stop');
      expect(result.failure.meta).toMatchObject({ removedConditions: [{ conditions: ['owner'] }] });
    }
  });

  it.each([
    ['db migrate, when the option accepts it', migration],
    ['db update', undefined],
  ])('removes a condition that a check cannot compare, under %s', async (_name, directory) => {
    const owner = { $ref: 'users', $id: new ObjectId('64b000000000000000000001'), $db: 'crm' };
    await createUsers({ $jsonSchema: usersSchema(name), owner });
    const operation = collMod(
      'users',
      {
        validator: { $jsonSchema: usersSchema(both) },
        validationLevel: 'strict',
        validationAction: 'error',
      },
      directory === undefined ? {} : { removeConditions: { owner } },
    );

    const result = await run([operation], usersContract(both), directory);

    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(await validatorOf()).toEqual({ $jsonSchema: usersSchema(both) });
  });

  const id = new ObjectId('64b000000000000000000001');

  it.each([
    ['with $db', { $ref: 'users', $id: id, $db: 'crm' }],
    ['with a dot in the collection name', { $ref: 'crm.users', $id: id }],
  ])('keeps a reference %s that the operation sets, in a second run too', async (_name, owner) => {
    await createUsers({ $jsonSchema: usersSchema(name), owner });
    const change = {
      ...migration,
      operations: [
        collMod('users', {
          validator: { $jsonSchema: usersSchema(both), owner },
          validationLevel: 'strict',
          validationAction: 'error',
        }),
      ],
      contract: usersContract(both),
    };

    for (const _run of ['first', 'second']) {
      const result = await migrate([change]);
      expect(result.ok, JSON.stringify(result)).toBe(true);
    }
    const input = '$md.options.validator.owner';
    const stored = await db()
      .collection('users')
      .aggregate([
        { $listCatalog: {} },
        { $project: { _id: 0, ref: { $getField: { field: { $literal: '$ref' }, input } } } },
      ])
      .toArray();
    expect(stored).toEqual([{ ref: owner.$ref }]);
  });

  it('leaves a check it cannot evaluate to the run, which names the operation', async () => {
    await createUsers({ $jsonSchema: usersSchema(name) });
    const operation = usersValidatorChange(both);
    const [check] = operation.postcheck;
    if (check === undefined) throw new Error('Expected a check after the validator change');
    const unsupported = {
      ...operation,
      postcheck: [{ ...check, filter: MongoFieldFilter.of('name', '$regex', 'users') }],
    };

    await expect(
      migrate([{ ...migration, operations: [unsupported], contract: usersContract(both) }]),
    ).rejects.toThrow('validator.users.update');
  });

  it('names the space and the migration of each stop, over two contract spaces', async () => {
    const live = { $jsonSchema: usersSchema(name), ...rule };
    await createUsers(live);
    await db().createCollection('audit', { validator: rule });

    const result = await migrate([
      {
        space: 'an-extension',
        dirName: '20270101T0000_audit',
        operations: [collMod('audit', { validator: {} })],
        contract: usersContract(name),
      },
      { ...migration, operations: [usersValidatorChange(both)], contract: usersContract(both) },
    ]);

    if (result.ok) throw new Error('Expected the run to stop');
    expect(result.failure.meta).toMatchObject({
      databaseUnchanged: true,
      removedConditions: [
        { space: 'an-extension', migration: '20270101T0000_audit', collection: 'audit' },
        { space: 'app', migration: migration.dirName, collection: 'users' },
      ],
    });
    expect(result.failure.why).toContain(
      'migration 20270101T0000_audit of extension "an-extension"',
    );
    expect(await validatorOf('audit')).toEqual(rule);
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

    expect(failure.why).not.toContain('removeConditions');
    expect(failure.why).toContain('of extension "an-extension"');
  });

  it("stops db update at an extension's migration, before the application's own change", async () => {
    const live = { $jsonSchema: usersSchema(name), ...rule };
    await createUsers(live);
    await db().createCollection('audit', { validator: rule });

    const result = await migrate([
      {
        space: 'an-extension',
        dirName: '20270101T0000_audit',
        operations: [collMod('audit', { validator: {} })],
        contract: usersContract(name),
      },
      { dirName: '', operations: [usersValidatorChange(both)], contract: usersContract(both) },
    ]);

    if (result.ok) throw new Error('Expected the run to stop');
    expect(result.failure.meta).toMatchObject({
      databaseUnchanged: true,
      removedConditions: [{ space: 'an-extension', collection: 'audit' }],
    });
    expect(result.failure.meta['removedConditions']).toHaveLength(1);
    expect(await validatorOf('audit')).toEqual(rule);
    expect(await validatorOf()).toEqual(live);
  });

  it('does not stop db update, which prints what it removes', async () => {
    await createUsers({ $jsonSchema: usersSchema(name), ...rule });

    const result = await run([usersValidatorChange(name)], usersContract(name));

    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(await validatorOf()).toEqual({ $jsonSchema: usersSchema(name) });
  });
});
