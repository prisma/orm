import { MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import { MongoControlDriver } from '@internal/driver-mongo/control';
import type {
  DatabasePolicies,
  MigrationOperationPolicy,
  MigrationPlan,
} from '@internal/framework-components/control';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';
import { MongoCollection, type MongoContract } from '@internal/mongo-contract';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { MongoMigrationRunner, serializeMongoOps } from '@internal/target-mongo/control';
import { collMod } from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { type Db, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach } from 'vitest';
import { createPrismaCollections } from '../prisma-collections';

const controlAdapter = new MongoControlAdapterImpl();
const policy: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'],
};

/** What a stopped run says of the next one when it recorded no migration. */
export function nextRunText(dirName: string, from = 'origin') {
  return `The database is recorded at contract ${from}, so the next run starts at migration "${dirName}" again.`;
}

/** A closed validator of a `users` collection whose documents require every one of `properties`. */
export function usersSchema(properties: Record<string, Record<string, unknown>>) {
  return {
    bsonType: 'object',
    required: ['_id', ...Object.keys(properties)],
    properties: { _id: { bsonType: 'objectId' }, ...properties },
    additionalProperties: false,
  };
}

/** A contract with one model, `User`, in a `users` collection with the validator `usersSchema` gives. */
export function usersContract(properties: Record<string, Record<string, unknown>>): MongoContract {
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
                  jsonSchema: usersSchema(properties),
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

/** The validator change `migration plan` writes for `users`, checking the documents first. */
export function usersValidatorChange(properties: Record<string, Record<string, unknown>>) {
  return collMod(
    'users',
    {
      validator: { $jsonSchema: usersSchema(properties) },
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

/**
 * Starts a MongoDB replica set for the file, empties the database and sets the signature before each
 * test, and returns the database and a function that runs operations against it.
 */
export function useUsersDatabase(dbName: string) {
  let replSet: MongoMemoryReplSet | undefined;
  let client: MongoClient | undefined;
  let database: Db | undefined;
  const live = (): Db => {
    if (database === undefined) throw new Error('The database is not started');
    return database;
  };
  const connected = (): MongoClient => {
    if (client === undefined) throw new Error('The database is not started');
    return client;
  };

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    client = new MongoClient(replSet.getUri());
    await client.connect();
    database = client.db(dbName);
  }, timeouts.spinUpMongoMemoryServer);

  afterAll(async () => {
    await client?.close();
    await replSet?.stop();
  }, timeouts.spinUpMongoMemoryServer);

  beforeEach(async () => {
    for (const collection of await live().listCollections().toArray()) {
      await live().dropCollection(collection.name);
    }
    await createPrismaCollections(live());
    await controlAdapter.initSignature(new MongoControlDriver(live(), connected()), 'app', {
      storageHash: 'origin',
      profileHash: 'p1',
    });
  });

  /** Runs `operations` as `db update` does, or, given a `directory`, as the migration in it; with `unsigned`, on a database without a contract signature, and with `policies`, on one that records them. */
  async function run(
    operations: readonly AnyMongoMigrationOperation[],
    contract: MongoContract,
    directory?: {
      readonly dirName: string;
      readonly spaceId?: string;
      readonly unsigned?: boolean;
      readonly policies?: DatabasePolicies;
    },
  ) {
    const unsigned = directory?.unsigned === true;
    if (unsigned) await live().collection('prisma_signatures').deleteMany({});
    if (directory?.spaceId !== undefined) {
      await controlAdapter.initSignature(
        new MongoControlDriver(live(), connected()),
        directory.spaceId,
        { storageHash: 'origin', profileHash: 'p1' },
      );
    }
    const plan: MigrationPlan = {
      targetId: 'mongo',
      operations: JSON.parse(serializeMongoOps(operations)),
      destination: { storageHash: 'dest' },
      ...(directory?.spaceId === undefined ? {} : { spaceId: directory.spaceId }),
    };
    return new MongoMigrationRunner(
      controlAdapter.createRunnerDependencies(new MongoControlDriver(live(), connected())),
    ).execute({
      plan,
      migrationEdges: [
        {
          ...buildFabricatedMigrationEdge({
            currentSignatureStorageHash: unsigned ? undefined : 'origin',
            destinationStorageHash: 'dest',
            operationCount: operations.length,
          }),
          ...(directory === undefined ? {} : { dirName: directory.dirName }),
        },
      ],
      destinationContract: contract,
      policy,
      frameworkComponents: [],
      ...(directory?.policies === undefined ? {} : { policiesInForce: directory.policies }),
    });
  }

  return { db: live, run };
}
