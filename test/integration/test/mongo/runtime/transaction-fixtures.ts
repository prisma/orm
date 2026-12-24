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
      },
    }),
  },
});

export const dbName = 'runtime_transaction';

/** MongoDB 9 refuses the settings `mongodb-memory-server` uses by default. */
export function startReplicaSet(): Promise<MongoMemoryReplSet> {
  return MongoMemoryReplSet.create({
    replSet: {
      count: 1,
      storageEngine: 'wiredTiger',
      configSettings: { heartbeatIntervalMillis: 200, electionTimeoutMillis: 2000 },
    },
  });
}

/** A client on a `MongoClient` of its own, with what that sent and the sessions it opened. */
export async function connectObserved(url: string, middleware: readonly MongoMiddleware[] = []) {
  const mongoClient = new MongoClient(url, { monitorCommands: true });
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
