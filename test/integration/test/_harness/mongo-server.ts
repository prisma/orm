import { randomBytes } from 'node:crypto';
import { buildExternalMongoUri, timeouts } from '@repo/test-utils';
import { MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll } from 'vitest';

export interface MongoTestLease {
  readonly connectionUri: string;
  readonly dbName: string;
  release(): Promise<void>;
}

let dbCounter = 0;
let sharedReplSetPromise: Promise<MongoMemoryReplSet> | undefined;
const sharedAdminClients = new Map<string, Promise<MongoClient>>();

function uniqueMongoDbName(prefix: string): string {
  dbCounter += 1;
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 16) || 'pt';
  return `${safePrefix}_${process.pid}_${dbCounter}_${randomBytes(3).toString('hex')}`;
}

function getSharedReplSet(): Promise<MongoMemoryReplSet> {
  if (sharedReplSetPromise === undefined) {
    const created = MongoMemoryReplSet.create({
      instanceOpts: [
        { launchTimeout: timeouts.spinUpMongoMemoryServer, storageEngine: 'wiredTiger' },
      ],
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    sharedReplSetPromise = created;
    created.catch(() => {
      if (sharedReplSetPromise === created) {
        sharedReplSetPromise = undefined;
      }
    });
  }
  return sharedReplSetPromise;
}

function getAdminClient(uri: string): Promise<MongoClient> {
  const existing = sharedAdminClients.get(uri);
  if (existing !== undefined) {
    return existing;
  }
  const created = new MongoClient(uri).connect();
  sharedAdminClients.set(uri, created);
  created.catch(() => {
    if (sharedAdminClients.get(uri) === created) {
      sharedAdminClients.delete(uri);
    }
  });
  return created;
}

afterAll(async () => {
  const clientPromises = [...sharedAdminClients.values()];
  sharedAdminClients.clear();
  for (const clientPromise of clientPromises) {
    await clientPromise.then((client) => client.close()).catch(() => undefined);
  }
  const replSetPromise = sharedReplSetPromise;
  sharedReplSetPromise = undefined;
  if (replSetPromise !== undefined) {
    await replSetPromise.then((replSet) => replSet.stop()).catch(() => undefined);
  }
}, timeouts.spinUpMongoMemoryServer);

/**
 * Acquires an isolated MongoDB database for a test or suite.
 *
 * When `TEST_MONGO_URI` is set (CI shared `mongo:7` replica-set container),
 * allocates a unique database name on that server and drops it on `release()`.
 * Otherwise lazily reuses one `MongoMemoryReplSet` per Vitest worker file and
 * isolates each call by unique database name + `dropDatabase()` cleanup.
 */
export async function acquireMongoDatabase(dbNamePrefix = 'test'): Promise<MongoTestLease> {
  const dbName = uniqueMongoDbName(dbNamePrefix);
  const externalUri = process.env['TEST_MONGO_URI'];
  const baseUri =
    externalUri !== undefined && externalUri.length > 0
      ? externalUri
      : (await getSharedReplSet()).getUri();
  const connectionUri = buildExternalMongoUri(baseUri, dbName);

  let released = false;
  return {
    connectionUri,
    dbName,
    async release() {
      if (released) return;
      released = true;
      try {
        const admin = await getAdminClient(baseUri);
        await admin.db(dbName).dropDatabase();
      } catch {
        // Ignore cleanup failure when the test or server already exited.
      }
    },
  };
}
