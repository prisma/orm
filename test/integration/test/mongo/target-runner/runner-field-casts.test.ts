import { MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import { asNamespaceId } from '@internal/contract/types';
import { MongoControlDriver } from '@internal/driver-mongo/control';
import type {
  MigrationOperationPolicy,
  MigrationPlan,
} from '@internal/framework-components/control';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';
import { MongoCollection, type MongoContract } from '@internal/mongo-contract';
import {
  type AnyMongoMigrationOperation,
  CreateIndexCommand,
} from '@internal/mongo-query-ast/control';
import { MongoMigrationRunner, serializeMongoOps } from '@internal/target-mongo/control';
import {
  castField,
  collMod,
  dataTransform,
  rawAggregate,
  rawUpdateMany,
} from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { type Db, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrismaCollections } from '../prisma-collections';
import { nextRunText } from './runner-users-fixtures';

const controlAdapter = new MongoControlAdapterImpl();
const policy: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'],
};

let replSet: MongoMemoryReplSet;
let client: MongoClient;
let db: Db;
const dbName = 'runner_field_casts_test';

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  client = new MongoClient(replSet.getUri());
  await client.connect();
  db = client.db(dbName);
}, timeouts.spinUpMongoMemoryServer);

afterAll(async () => {
  await client?.close();
  await replSet?.stop();
}, timeouts.spinUpMongoMemoryServer);

beforeEach(async () => {
  const collections = await db.listCollections().toArray();
  for (const col of collections) {
    await db.dropCollection(col['name'] as string);
  }
  await createPrismaCollections(db);
  await controlAdapter.initSignature(new MongoControlDriver(db, client), 'app', {
    storageHash: 'origin',
    profileHash: 'p1',
  });
});

function schemaWith(properties: Record<string, Record<string, unknown>>) {
  return {
    bsonType: 'object',
    required: ['_id', ...Object.keys(properties)],
    properties: { _id: { bsonType: 'objectId' }, ...properties },
    additionalProperties: false,
  };
}

function usersContract(properties: Record<string, Record<string, unknown>>): MongoContract {
  return {
    target: 'mongo',
    targetFamily: 'mongo',
    profileHash: 'p1',
    requiredCapabilities: [],
    extensions: {},
    meta: {},
    roots: {},
    domain: {
      namespaces: {
        unbound: {
          models: {
            User: {
              fields: Object.fromEntries(Object.keys(properties).map((field) => [field, {}])),
              relations: {},
              storage: {
                collection: 'users',
                fields: Object.fromEntries(
                  Object.keys(properties).map((field) => [field, { field }]),
                ),
              },
            },
          },
        },
      },
    },
    storage: {
      storageHash: 'dest',
      namespaces: {
        unbound: {
          id: 'unbound',
          kind: 'mongo-namespace',
          entries: {
            collection: {
              users: new MongoCollection({
                validator: {
                  jsonSchema: schemaWith(properties),
                  validationLevel: 'strict',
                  validationAction: 'error',
                },
              }),
            },
          },
        },
      },
    },
  } as unknown as MongoContract;
}

function validatorChange(properties: Record<string, Record<string, unknown>>) {
  return collMod(
    'users',
    {
      validator: { $jsonSchema: schemaWith(properties) },
      validationLevel: 'strict',
      validationAction: 'error',
    },
    {
      id: 'validator.users.update',
      label: 'Update validator on users',
      operationClass: 'widening',
      checkDocuments: true,
    },
  );
}

async function run(operations: readonly AnyMongoMigrationOperation[], contract: MongoContract) {
  const plan: MigrationPlan = {
    targetId: 'mongo',
    operations: JSON.parse(serializeMongoOps(operations)),
    destination: { storageHash: 'dest' },
  };
  const runner = new MongoMigrationRunner(
    controlAdapter.createRunnerDependencies(new MongoControlDriver(db, client)),
  );
  return runner.execute({
    plan,
    migrationEdges: [
      {
        ...buildFabricatedMigrationEdge({
          currentSignatureStorageHash: 'origin',
          destinationStorageHash: 'dest',
          operationCount: operations.length,
        }),
        dirName: '20261201T0000_change',
      },
    ],
    destinationContract: contract,
    policy,
    frameworkComponents: [],
  });
}

async function types(field: string): Promise<unknown[]> {
  const documents = await db
    .collection('users')
    .aggregate([{ $sort: { name: 1 } }, { $project: { _id: 0, type: { $type: `$${field}` } } }])
    .toArray();
  return documents.map((document) => document['type']);
}

describe('MongoMigrationRunner, a cast of a field', () => {
  it(
    'casts Int to Int64 in every document, and the validator change then finds every document fits',
    async () => {
      await db.createCollection('users');
      await db.collection('users').insertMany([
        { name: 'Ada', age: 36 },
        { name: 'Bo', age: 41 },
      ]);
      const contract = usersContract({ name: { bsonType: 'string' }, age: { bsonType: 'long' } });

      const result = await run(
        [
          castField({ collection: 'users', field: 'age', from: ['int'], to: 'long' }),
          validatorChange({ name: { bsonType: 'string' }, age: { bsonType: 'long' } }),
        ],
        contract,
      );

      expect(result.ok ? result.value.operationsExecuted : result.failure).toBe(2);
      expect(await types('age')).toEqual(['long', 'long']);
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'casts "42" to 42 and fails on "abc", naming the field and --convert',
    async () => {
      await db.createCollection('users');
      await db.collection('users').insertMany([
        { name: 'Ada', age: '42' },
        { name: 'Bo', age: 'abc' },
      ]);
      const contract = usersContract({ name: { bsonType: 'string' }, age: { bsonType: 'int' } });

      const result = await run(
        [
          castField({ collection: 'users', field: 'age', from: ['string'], to: 'int' }),
          validatorChange({ name: { bsonType: 'string' }, age: { bsonType: 'int' } }),
        ],
        contract,
      );

      if (result.ok) throw new Error('Expected the cast to fail on "abc"');
      expect({
        code: result.failure.code,
        message: result.failure.message,
        why: result.failure.why,
        meta: result.failure.meta,
      }).toEqual({
        code: 'MIGRATION.EXECUTION_FAILED',
        message:
          'Operation field.users.age.cast(int) failed: a value of field "User.age" in collection users cannot be cast to int',
        why: `MongoDB's $convert met a value of field "User.age" it cannot cast to int: Failed to parse number 'abc' in $convert with no onError value: Did not consume whole string. Documents cast before that value stay cast, and a re-run casts the rest. Until it does, a document already cast holds a type the collection's current validator does not allow, so updates to it fail. ${nextRunText('20261201T0000_change')} The operations that ran before the failure stay applied.`,
        meta: {
          operationId: 'field.users.age.cast(int)',
          mongoCode: 241,
          failedTypeChange: {
            field: {
              kind: 'field',
              namespaceId: asNamespaceId('unbound'),
              model: 'User',
              field: 'age',
            },
            by: 'cast',
            reason: 'value',
            operationIndex: 0,
          },
          databaseUnchanged: false,
        },
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'skips a finished cast on a re-run once the value it failed on is fixed',
    async () => {
      await db.createCollection('users');
      await db.collection('users').insertMany([
        { name: 'Ada', age: 36, code: '7' },
        { name: 'Bo', age: 41, code: 'x' },
      ]);
      const properties = {
        name: { bsonType: 'string' },
        age: { bsonType: 'long' },
        code: { bsonType: 'int' },
      };
      const operations = [
        castField({ collection: 'users', field: 'age', from: ['int'], to: 'long' }),
        castField({ collection: 'users', field: 'code', from: ['string'], to: 'int' }),
        validatorChange(properties),
      ];
      const contract = usersContract(properties);

      const stopped = await run(operations, contract);
      await db.collection('users').updateOne({ code: 'x' }, { $set: { code: '8' } });
      const finished = await run(operations, contract);

      expect({
        stopped: stopped.ok ? 'ok' : stopped.failure.code,
        finished: finished.ok ? finished.value.operationsExecuted : finished.failure,
        codes: await types('code'),
        ages: await types('age'),
      }).toEqual({
        stopped: 'MIGRATION.EXECUTION_FAILED',
        finished: 2,
        codes: ['int', 'int'],
        ages: ['long', 'long'],
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );
});

describe('MongoMigrationRunner, a data transform filled in by the user', () => {
  it(
    'converts the documents, lets the validator change prove them, and is skipped on a re-run',
    async () => {
      await db.createCollection('users');
      await db.collection('users').insertMany([
        { name: 'Ada', age: '42' },
        { name: 'Bo', age: 'forty' },
      ]);
      const properties = { name: { bsonType: 'string' }, age: { bsonType: 'int' } };
      const notInt = { age: { $ne: null, $not: { $type: ['int'] } } };
      const operations = [
        dataTransform('User.age', {
          check: { source: () => rawAggregate('users', [{ $match: notInt }, { $limit: 1 }]) },
          run: () =>
            rawUpdateMany(
              'users',
              notInt,
              [{ $set: { age: { $convert: { input: '$age', to: 'int', onError: 0 } } } }],
              { bypassDocumentValidation: true },
            ),
        }),
        validatorChange(properties),
      ];
      const contract = usersContract(properties);

      const first = await run(operations, contract);
      await controlAdapter.updateSignature(
        new MongoControlDriver(db, client),
        'app',
        { storageHash: 'dest' },
        {
          storageHash: 'origin',
          profileHash: 'p1',
        },
      );
      const again = await run(operations, contract);

      expect({
        first: first.ok ? first.value.operationsExecuted : first.failure,
        again: again.ok ? again.value.operationsExecuted : again.failure,
        ages: await types('age'),
      }).toEqual({ first: 2, again: 0, ages: ['int', 'int'] });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'converts each document once when a --convert update that stopped part way runs again',
    async () => {
      await db.createCollection('users');
      await db.collection('users').insertMany([
        { name: 'Ada', age: '42' },
        { name: 'Bo', age: 'forty' },
        { name: 'Cy', age: '7' },
      ]);
      const properties = {
        name: { bsonType: 'string' },
        age: { bsonType: 'int' },
        conversions: { bsonType: 'int' },
      };
      const notInt = { age: { $ne: null, $not: { $type: ['int'] } } };
      const operations = [
        dataTransform('User.age', {
          check: { source: () => rawAggregate('users', [{ $match: notInt }, { $limit: 1 }]) },
          run: () =>
            rawUpdateMany(
              'users',
              notInt,
              [
                {
                  $set: {
                    age: { $toInt: '$age' },
                    conversions: { $add: [{ $ifNull: ['$conversions', 0] }, 1] },
                  },
                },
              ],
              { bypassDocumentValidation: true },
            ),
        }),
        validatorChange(properties),
      ];
      const contract = usersContract(properties);

      const stopped = await run(operations, contract);
      const convertedBeforeTheStop = await db
        .collection('users')
        .find({ age: { $type: 'int' } }, { projection: { _id: 0, name: 1 } })
        .toArray();
      await db.collection('users').updateOne({ name: 'Bo' }, { $set: { age: '40' } });
      const finished = await run(operations, contract);

      expect({
        stopped: stopped.ok ? 'ok' : stopped.failure.code,
        convertedBeforeTheStop,
        finished: finished.ok ? finished.value.operationsExecuted : finished.failure,
        documents: await db
          .collection('users')
          .find({}, { projection: { _id: 0 } })
          .sort({ name: 1 })
          .toArray(),
      }).toEqual({
        stopped: 'MIGRATION.EXECUTION_FAILED',
        convertedBeforeTheStop: [{ name: 'Ada' }],
        finished: 2,
        documents: [
          { name: 'Ada', age: 42, conversions: 1 },
          { name: 'Bo', age: 40, conversions: 1 },
          { name: 'Cy', age: 7, conversions: 1 },
        ],
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );
});

describe('MongoMigrationRunner, a data transform whose update MongoDB cannot convert', () => {
  const failureOf = async (
    transform: AnyMongoMigrationOperation,
    properties: Record<string, Record<string, unknown>>,
  ) => {
    const result = await run([transform, validatorChange(properties)], usersContract(properties));
    if (result.ok) throw new Error('Expected the data transform to fail');
    return {
      message: result.failure.message,
      why: result.failure.why,
      failedTypeChange: result.failure.meta.failedTypeChange,
    };
  };
  const conversionWhy = (reason: string) =>
    `MongoDB stopped the data transform's update: ${reason}. Documents it updated before that value stay updated. Until a re-run finishes, a document the update already changed may no longer fit the collection's current validator, so updates to it fail. When the command runs again, this update changes only the documents its filter still selects, the same documents its check finds. A document it already took out of that filter is not changed again. A document it changed but left inside that filter, as an update of only other fields does, is changed again. Fix the update in the migration's migration.ts; then run that migration.ts with node; then run the command again; operations that already ran are skipped. ${nextRunText('20261201T0000_change')} The operations that ran before the failure stay applied.`;

  it(
    "reports the user's update failing, not a type change, for a filled --convert",
    async () => {
      await db.createCollection('users');
      await db.collection('users').insertMany([{ name: 'Ada', age: 'forty' }]);
      const properties = { name: { bsonType: 'string' }, age: { bsonType: 'int' } };
      const notInt = { age: { $ne: null, $not: { $type: ['int'] } } };

      expect(
        await failureOf(
          dataTransform('User.age', {
            check: { source: () => rawAggregate('users', [{ $match: notInt }, { $limit: 1 }]) },
            run: () =>
              rawUpdateMany(
                'users',
                notInt,
                [{ $set: { age: { $convert: { input: '$age', to: 'int' } } } }],
                { bypassDocumentValidation: true },
              ),
          }),
          properties,
        ),
      ).toEqual({
        message:
          'Operation data_transform.User.age failed: its update met a value MongoDB cannot convert',
        why: conversionWhy(
          "Failed to parse number 'forty' in $convert with no onError value: Did not consume whole string",
        ),
        failedTypeChange: undefined,
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    "reports the user's update failing, not a type change, for a filled --backfill",
    async () => {
      await db.createCollection('users');
      await db.collection('users').insertMany([{ name: 'Ada' }]);
      const properties = { name: { bsonType: 'string' }, plan: { bsonType: 'int' } };
      const missing = { $or: [{ plan: { $exists: false } }, { plan: null }] };

      expect(
        await failureOf(
          dataTransform('User.plan', {
            check: { source: () => rawAggregate('users', [{ $match: missing }, { $limit: 1 }]) },
            run: () =>
              rawUpdateMany(
                'users',
                missing,
                [{ $set: { plan: { $convert: { input: '$name', to: 'int' } } } }],
                { bypassDocumentValidation: true },
              ),
          }),
          properties,
        ),
      ).toEqual({
        message:
          'Operation data_transform.User.plan failed: its update met a value MongoDB cannot convert',
        why: conversionWhy(
          "Failed to parse number 'Ada' in $convert with no onError value: Did not consume whole string",
        ),
        failedTypeChange: undefined,
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );
});

describe('MongoMigrationRunner, a unique index build that meets a duplicate value', () => {
  it(
    'names the index by the name MongoDB gives it when the call gives none',
    async () => {
      await db.createCollection('users');
      await db.collection('users').insertMany([{ name: 'Ada' }, { name: 'Bo' }]);
      const properties = { name: { bsonType: 'string' } };

      const result = await run(
        [
          {
            id: 'index.users.create',
            label: 'Create a unique index on email',
            operationClass: 'additive',
            precheck: [],
            execute: [
              {
                description: 'create index',
                command: new CreateIndexCommand('users', [{ field: 'email', direction: 1 }], {
                  unique: true,
                }),
              },
            ],
            postcheck: [],
          },
        ],
        usersContract(properties),
      );

      if (result.ok) throw new Error('Expected the index build to fail');
      expect(result.failure.message).toBe(
        'Operation index.users.create failed: the unique index email_1 cannot be built, because two documents in collection users hold the same value { email: null }',
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );
});

describe('MongoMigrationRunner, a data transform whose update MongoDB refuses for another reason', () => {
  it(
    "points to the user's update, not the planner's advice, for a duplicate key",
    async () => {
      await db.createCollection('users');
      await db.collection('users').createIndex({ code: 1 }, { unique: true, sparse: true });
      await db.collection('users').insertMany([{ name: 'Ada' }, { name: 'Bo' }]);
      const missing = { $expr: { $in: [{ $type: '$code' }, ['missing', 'null']] } };

      const result = await run(
        [
          dataTransform('User.code', {
            check: { source: () => rawAggregate('users', [{ $match: missing }, { $limit: 1 }]) },
            run: () =>
              rawUpdateMany('users', missing, [{ $set: { code: 'same' } }], {
                bypassDocumentValidation: true,
              }),
          }),
        ],
        usersContract({ name: { bsonType: 'string' }, code: { bsonType: 'string' } }),
      );

      if (result.ok) throw new Error('Expected the data transform to fail on a duplicate key');
      expect({
        message: result.failure.message.split(': ')[0],
        why: result.failure.why,
      }).toEqual({
        message: 'Operation data_transform.User.code failed',
        why: `Documents the update changed before the error stay changed. Until a re-run finishes, a document the update already changed may no longer fit the collection's current validator, so updates to it fail. When the command runs again, this update changes only the documents its filter still selects, the same documents its check finds. A document it already took out of that filter is not changed again. A document it changed but left inside that filter, as an update of only other fields does, is changed again. Fix what MongoDB names; when it comes from the update, change it in the migration's migration.ts; then run that migration.ts with node. Then run the command again; operations that already ran are skipped. ${nextRunText('20261201T0000_change')} The operations that ran before the failure stay applied.`,
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );
});
