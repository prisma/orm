import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { defineContract, field, index, model, type } from '@internal/mongo/contract-builder';
import mongo from '@internal/mongo/runtime';
import type { MongoMiddleware } from '@internal/mongo-runtime';
import { type ClientSession, type CommandStartedEvent, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { vi } from 'vitest';

export const contract = defineContract({
  models: {
    Product: model('Product', {
      collection: 'products',
      fields: {
        _id: field.scalar(type.ObjectId()),
        sku: field.scalar(type.Int32()),
        stock: field.scalar(type.Int32()),
      },
      indexes: [index({ sku: 1 }, { unique: true })],
    }),
    Movement: model('Movement', {
      collection: 'movements',
      fields: {
        _id: field.scalar(type.ObjectId()),
        sku: field.scalar(type.Int32()),
        details: field.scalar(type.Json()),
      },
    }),
  },
});

export const dbName = 'runtime_transaction';

/** MongoDB 9 refuses the settings `mongodb-memory-server` uses by default. */
export function startReplicaSet(): Promise<MongoMemoryReplSet> {
  return MongoMemoryReplSet.create({
    instanceOpts: [{ args: ['--setParameter', 'enableTestCommands=1'] }],
    replSet: {
      count: 1,
      storageEngine: 'wiredTiger',
      configSettings: { heartbeatIntervalMillis: 200, electionTimeoutMillis: 2000 },
    },
  });
}

/** A client on a `MongoClient` of its own, with what that sent and the sessions it opened. */
export async function connectObserved(
  url: string,
  middleware: readonly MongoMiddleware[] = [],
  ClientClass: typeof MongoClient = MongoClient,
) {
  const mongoClient = new ClientClass(url, { monitorCommands: true });
  await mongoClient.connect();
  const sent: string[] = [];
  mongoClient.on('commandStarted', ({ commandName }: CommandStartedEvent) => {
    sent.push(commandName);
  });
  const startSession = vi.spyOn(mongoClient, 'startSession');
  const db = mongo({ contract, mongoClient, dbName, middleware });
  return {
    db,
    runtime: await db.runtime(),
    mongoClient,
    sent,
    openSessions: (): ClientSession[] =>
      startSession.mock.results.map(({ value }) => value).filter((session) => !session.hasEnded),
    close: async () => {
      await db.close();
      await mongoClient.close();
    },
  };
}

export type Observed = Awaited<ReturnType<typeof connectObserved>>;

/** A second copy of the `mongodb` package, as an application that also uses Mongoose can have. Its classes are not those of the first. */
export function secondCopyOfMongodb(): typeof import('mongodb') {
  const require = createRequire(import.meta.url);
  const folder = dirname(require.resolve('mongodb'));
  const loaded = Object.keys(require.cache).filter((path) => path.startsWith(folder));
  const first = loaded.map((path) => [path, require.cache[path]] as const);
  for (const path of loaded) delete require.cache[path];
  try {
    return require('mongodb');
  } finally {
    for (const [path, module] of first) require.cache[path] = module;
  }
}

/** The loop the documentation gives. */
function canRunAgain(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if ('hasErrorLabel' in error && typeof error.hasErrorLabel === 'function') {
    if (error.hasErrorLabel('UnknownTransactionCommitResult')) return false;
    if (error.hasErrorLabel('TransientTransactionError')) return true;
  }
  return canRunAgain(error.cause);
}

export async function withRetries<T>(run: () => Promise<T>, attempts = 5): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt === attempts || !canRunAgain(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 20 * 2 ** attempt));
    }
  }
}
