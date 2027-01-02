import mongo, { type MongoOptions } from '@internal/mongo/runtime';
import { timeouts } from '@repo/test-utils';
import { MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { contract } from './contract';

export type Contract = typeof contract;

export interface UpsertServer {
  readonly uri: string;
  readonly client: MongoClient;
  stop(): Promise<void>;
}

export async function startServer(): Promise<UpsertServer> {
  const replSet = await MongoMemoryReplSet.create({
    instanceOpts: [
      { launchTimeout: timeouts.spinUpMongoMemoryServer, storageEngine: 'wiredTiger' },
    ],
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  const uri = replSet.getUri();
  const client = new MongoClient(uri);
  await client.connect();
  return {
    uri,
    client,
    stop: async () => {
      await client.close();
      await replSet.stop();
    },
  };
}

export function ormOver(
  mongoClient: MongoClient,
  dbName: string,
  middleware: NonNullable<MongoOptions<Contract>['middleware']> = [],
) {
  return mongo({ contract, mongoClient, dbName, middleware });
}

export async function createCollections(
  client: MongoClient,
  dbName: string,
  options: { readonly validators: boolean },
): Promise<void> {
  const db = client.db(dbName);
  const collections = contract.storage.namespaces['unbound']?.entries.collection ?? {};
  for (const [name, { validator }] of Object.entries(collections)) {
    if (validator === undefined) throw new Error(`${name} has no validator`);
    await db.createCollection(
      name,
      options.validators
        ? {
            validator: { $jsonSchema: validator.jsonSchema },
            validationLevel: validator.validationLevel,
            validationAction: validator.validationAction,
          }
        : {},
    );
  }
  await db.collection('accounts').createIndex({ owner: 1, name: 1 }, { unique: true });
  await db.collection('docs').createIndex({ key: 1 }, { unique: true });
  await db.collection('tasks').createIndex({ code: 1 }, { unique: true });
}
