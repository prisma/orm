import { MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import { MongoControlDriver } from '@internal/driver-mongo/control';
import type {
  MigrationOperationPolicy,
  MigrationPlan,
} from '@internal/framework-components/control';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';
import { MongoCollection, type MongoContract } from '@internal/mongo-contract';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { MongoMigrationRunner, serializeMongoOps } from '@internal/target-mongo/control';
import { collMod, createIndex, setValidation } from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { type Db, MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrismaCollections } from '../prisma-collections';
import { nextRunText } from './runner-users-fixtures';

const controlAdapter = new MongoControlAdapterImpl();
const policy: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive'],
};

let replSet: MongoMemoryReplSet;
let client: MongoClient;
let db: Db;
const dbName = 'runner_validator_document_check_test';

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

const schemaWithPlan = {
  bsonType: 'object',
  required: ['_id', 'name', 'plan'],
  properties: {
    _id: { bsonType: 'objectId' },
    name: { bsonType: 'string' },
    plan: { bsonType: 'string' },
  },
  additionalProperties: false,
};

const CHECK_DOCUMENTS_FALSE =
  'If no database has applied the migration, you can instead change its migration.ts: set checkDocuments to false on this operation, which leaves the documents that do not fit as they are, and MongoDB can then refuse updates to them. Then run that migration.ts with node, and run the command again.';
const NO_VALIDATOR_BY_HAND = 'Change them with an update in mongosh.';
const usersWithPlan = {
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
            fields: { name: {}, plan: {} },
            relations: {},
            storage: {
              collection: 'users',
              fields: { name: { field: 'name' }, plan: { field: 'plan' } },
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
                jsonSchema: schemaWithPlan,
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

function addPlanValidator(checkDocuments: boolean | undefined): AnyMongoMigrationOperation {
  return collMod(
    'users',
    {
      validator: { $jsonSchema: schemaWithPlan },
      validationLevel: 'strict',
      validationAction: 'error',
    },
    {
      id: 'validator.users.update',
      label: 'Update validator on users',
      operationClass: 'widening',
      ...(checkDocuments === undefined ? {} : { checkDocuments }),
    },
  );
}

async function run(
  operations: readonly AnyMongoMigrationOperation[],
  destinationContract: MongoContract = usersWithPlan,
  directory?: { readonly dirName: string; readonly spaceId?: string },
) {
  const plan: MigrationPlan = {
    targetId: 'mongo',
    operations: JSON.parse(serializeMongoOps(operations)),
    destination: { storageHash: 'dest' },
    ...(directory?.spaceId === undefined ? {} : { spaceId: directory.spaceId }),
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
        ...(directory === undefined ? {} : { dirName: directory.dirName }),
      },
    ],
    destinationContract,
    policy,
    frameworkComponents: [],
  });
}

/** Moves the signature back, so that the same migration can run again. */
async function signAtOriginAgain(): Promise<void> {
  await controlAdapter.updateSignature(
    new MongoControlDriver(db, client),
    'app',
    { storageHash: 'dest' },
    { storageHash: 'origin', profileHash: 'p1' },
  );
}

async function validatorOfUsers(): Promise<unknown> {
  const [info] = await db.listCollections({ name: 'users' }, { nameOnly: false }).toArray();
  return info !== undefined && 'options' in info ? info.options?.['validator'] : undefined;
}

describe('MongoMigrationRunner, a validator change that checks the documents first', () => {
  it(
    'stops with the count, one _id and the query that finds the rest when documents do not fit',
    async () => {
      const lacking = new ObjectId('64b7f0c2a1b2c3d4e5f60718');
      await db.createCollection('users');
      await db.collection('users').insertMany([
        { _id: lacking, name: 'Ada' },
        { _id: new ObjectId('64b7f0c2a1b2c3d4e5f60719'), name: 'Bo' },
        { _id: new ObjectId('64b7f0c2a1b2c3d4e5f6071a'), name: 'Cy', plan: 'free' },
      ]);

      const result = await run([addPlanValidator(true)]);

      if (result.ok) throw new Error('Expected the validator change to stop at its document check');
      const query = `db.getCollection("users").find(${JSON.stringify({ $nor: [{ $jsonSchema: schemaWithPlan }] })})`;
      expect({
        code: result.failure.code,
        message: result.failure.message,
        why: result.failure.why,
        meta: result.failure.meta,
        validator: await validatorOfUsers(),
      }).toEqual({
        code: 'MIGRATION.PRECHECK_FAILED',
        message:
          'Operation validator.users.update stopped: 2 documents in collection users do not fit the new validator',
        why: `This validator change makes "plan" required. One of them has _id ObjectId("64b7f0c2a1b2c3d4e5f60718"). That document has no "plan". Find them all with ${query} in mongosh. The next steps say how to give "plan" a value. This operation did not change the validator. Once the documents are fixed, run the command again; operations that already ran are skipped. The failed apply changed nothing.`,
        meta: {
          databaseUnchanged: true,
          operationId: 'validator.users.update',
          documentsFailingValidator: {
            collection: 'users',
            documents: 2,
            documentId: 'ObjectId("64b7f0c2a1b2c3d4e5f60718")',
            query,
            requires: ['name', 'plan'],
            retypes: [],
          },
        },
        validator: undefined,
      });
      const printed = /\.find\((.*)\) in mongosh/.exec(result.failure.why ?? '')?.[1];
      expect(
        await db
          .collection('users')
          .find(JSON.parse(printed ?? 'null'))
          .toArray(),
      ).toHaveLength(2);
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'names migration.ts and checkDocuments only for an application migration on disk, which has a migration.ts',
    async () => {
      await db.createCollection('users');
      await db
        .collection('users')
        .insertOne({ _id: new ObjectId('64b7f0c2a1b2c3d4e5f60718'), name: 'Ada' });

      const fromMigration = await run([addPlanValidator(true)], usersWithPlan, {
        dirName: '20261201T0000_plan',
      });
      await controlAdapter.initSignature(new MongoControlDriver(db, client), 'audit', {
        storageHash: 'origin',
        profileHash: 'p1',
      });
      const fromExtension = await run([addPlanValidator(true)], usersWithPlan, {
        dirName: '20261201T0000_plan',
        spaceId: 'audit',
      });

      if (fromMigration.ok) {
        throw new Error('Expected the validator change to stop at its document check');
      }
      const query = `db.getCollection("users").find(${JSON.stringify({ $nor: [{ $jsonSchema: schemaWithPlan }] })})`;
      expect(fromMigration.failure.why).toBe(
        `This validator change makes "plan" required. It has _id ObjectId("64b7f0c2a1b2c3d4e5f60718"). That document has no "plan". Find them all with ${query} in mongosh. The next steps say how to give "plan" a value. ${CHECK_DOCUMENTS_FALSE} This operation did not change the validator. Once the documents are fixed, run the command again; operations that already ran are skipped. ${nextRunText('20261201T0000_plan')} The failed apply changed nothing.`,
      );
      if (fromExtension.ok) {
        throw new Error('Expected the validator change to stop at its document check');
      }
      expect(fromExtension.failure.why).toBe(
        `This validator change makes "plan" required. It has _id ObjectId("64b7f0c2a1b2c3d4e5f60718"). That document has no "plan". Find them all with ${query} in mongosh. ${NO_VALIDATOR_BY_HAND} This migration belongs to an extension, so only a new version of the extension can change its operations. This operation did not change the validator. Once the documents are fixed, run the command again; operations that already ran are skipped. ${nextRunText('20261201T0000_plan')} The failed apply changed nothing.`,
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'says the operations before it stay applied when an index was created first',
    async () => {
      await db.createCollection('users');
      await db
        .collection('users')
        .insertOne({ _id: new ObjectId('64b7f0c2a1b2c3d4e5f60718'), name: 'Ada' });

      const result = await run([
        createIndex('users', [{ field: 'name', direction: 1 }]),
        addPlanValidator(true),
      ]);

      if (result.ok) throw new Error('Expected the validator change to stop at its document check');
      const query = `db.getCollection("users").find(${JSON.stringify({ $nor: [{ $jsonSchema: schemaWithPlan }] })})`;
      expect({
        why: result.failure.why,
        databaseUnchanged: result.failure.meta.databaseUnchanged,
        indexes: (await db.collection('users').indexes()).map(({ name }) => name),
      }).toEqual({
        why: `This validator change makes "plan" required. It has _id ObjectId("64b7f0c2a1b2c3d4e5f60718"). That document has no "plan". Find them all with ${query} in mongosh. The next steps say how to give "plan" a value. This operation did not change the validator. Once the documents are fixed, run the command again; operations that already ran are skipped. The operations that ran before the failure stay applied.`,
        databaseUnchanged: false,
        indexes: ['_id_', 'name_1'],
      });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'names only what the document lacks, not a newly required field it holds',
    async () => {
      const before = {
        bsonType: 'object',
        required: ['_id', 'nm'],
        properties: { _id: { bsonType: 'objectId' }, nm: { bsonType: 'string' } },
      };
      const after = {
        bsonType: 'object',
        required: ['_id', 'fn', 'nm'],
        properties: {
          _id: { bsonType: 'objectId' },
          fn: { bsonType: 'string' },
          nm: { bsonType: 'string' },
        },
      };
      await db.createCollection('users', { validator: { $jsonSchema: before } });
      await db
        .collection('users')
        .insertOne(
          { _id: new ObjectId('64b7f0c2a1b2c3d4e5f60718'), fn: 'Ann' },
          { bypassDocumentValidation: true },
        );

      const result = await run([
        setValidation('users', after, {
          validationLevel: 'strict',
          validationAction: 'error',
          checkDocuments: true,
        }),
      ]);

      if (result.ok) throw new Error('Expected the validator change to stop at its document check');
      expect(result.failure.why?.split(' Find them all')[0]).toBe(
        'It has _id ObjectId("64b7f0c2a1b2c3d4e5f60718"). That document has no "nm".',
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'names no nested key a document does not lack, for a list element that is not an object and a missing object',
    async () => {
      const address = (required: readonly string[]) => ({
        bsonType: 'object',
        ...(required.length === 0 ? {} : { required }),
        properties: { line1: { bsonType: 'string' } },
      });
      const schema = (required: readonly string[]) => ({
        bsonType: 'object',
        required: ['_id'],
        properties: {
          _id: { bsonType: 'objectId' },
          addresses: { bsonType: 'array', items: address(required) },
          home: address(required),
        },
      });
      await db.createCollection('users', { validator: { $jsonSchema: schema([]) } });
      await db
        .collection('users')
        .insertOne(
          { _id: new ObjectId('64b7f0c2a1b2c3d4e5f60719'), addresses: [{ line1: 'a' }, null] },
          { bypassDocumentValidation: true },
        );

      const result = await run([
        setValidation('users', schema(['line1']), {
          validationLevel: 'strict',
          validationAction: 'error',
          checkDocuments: true,
        }),
      ]);

      if (result.ok) throw new Error('Expected the validator change to stop at its document check');
      expect(result.failure.why?.split(' Find them all')[0]).toBe(
        'This validator change changes what "addresses" accepts. It has _id ObjectId("64b7f0c2a1b2c3d4e5f60719"). That document holds an element in "addresses" that is not an object.',
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'names a nested key the object a document holds lacks, beside a list element that is not an object',
    async () => {
      const address = (required: readonly string[]) => ({
        bsonType: 'object',
        ...(required.length === 0 ? {} : { required }),
        additionalProperties: false,
        properties: { line1: { bsonType: 'string' }, zip: { bsonType: ['null', 'string'] } },
      });
      const schema = (required: readonly string[]) => ({
        bsonType: 'object',
        required: ['_id'],
        properties: {
          _id: { bsonType: 'objectId' },
          addresses: { bsonType: 'array', items: address(required) },
          home: { oneOf: [{ bsonType: 'null' }, address(required)] },
        },
      });
      await db.createCollection('users', { validator: { $jsonSchema: schema([]) } });
      await db.collection('users').insertOne(
        {
          _id: new ObjectId('64b7f0c2a1b2c3d4e5f6071a'),
          addresses: [null, { line1: 'a' }],
          home: { zip: '9' },
        },
        { bypassDocumentValidation: true },
      );

      const result = await run([
        setValidation('users', schema(['line1']), {
          validationLevel: 'strict',
          validationAction: 'error',
          checkDocuments: true,
        }),
      ]);

      if (result.ok) throw new Error('Expected the validator change to stop at its document check');
      expect(result.failure.why?.split(' Find them all')[0]).toBe(
        'This validator change makes "home.line1" required and changes what "addresses" and "home" accept. It has _id ObjectId("64b7f0c2a1b2c3d4e5f6071a"). That document holds an element in "addresses" that is not an object and has no "home.line1".',
      );
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'applies the validator when every document fits',
    async () => {
      await db.createCollection('users');
      await db.collection('users').insertOne({ name: 'Ada', plan: 'free' });

      const result = await run([addPlanValidator(true)]);

      expect(result.ok ? result.value.operationsExecuted : result.failure).toBe(1);
      expect(await validatorOfUsers()).toEqual({ $jsonSchema: schemaWithPlan });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'applies the validator over documents that do not fit when checkDocuments is left out or false',
    async () => {
      await db.createCollection('users');
      await db.collection('users').insertOne({ name: 'Ada' });

      const leftOut = await run([addPlanValidator(undefined)]);
      await db.command({ collMod: 'users', validator: {} });
      await signAtOriginAgain();
      const setFalse = await run([
        setValidation('users', schemaWithPlan, {
          validationLevel: 'strict',
          validationAction: 'error',
          checkDocuments: false,
        }),
      ]);

      expect([leftOut.ok, setFalse.ok]).toEqual([true, true]);
      expect(await validatorOfUsers()).toEqual({ $jsonSchema: schemaWithPlan });
    },
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'does not check again on a re-run after the validator was set',
    async () => {
      await db.createCollection('users');
      await db.collection('users').insertOne({ name: 'Ada', plan: 'free' });
      const first = await run([addPlanValidator(true)]);
      expect(first.ok).toBe(true);
      await db.collection('users').insertOne({ name: 'Bo' }, { bypassDocumentValidation: true });
      await signAtOriginAgain();

      const again = await run([
        setValidation('users', schemaWithPlan, {
          validationLevel: 'strict',
          validationAction: 'error',
          checkDocuments: true,
        }),
      ]);

      expect(again.ok ? again.value.operationsExecuted : again.failure).toBe(0);
    },
    timeouts.spinUpMongoMemoryServer,
  );
});
