import type { MongoTransaction } from '@internal/mongo-lowering';
import type { AnyMongoDmlWireCommand } from '@internal/mongo-wire';
import { type ClientSession, type CommandStartedEvent, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { vi } from 'vitest';
import mongoRuntimeDriver, { type MongoRuntimeDriver } from '../src/exports/runtime';

export const dbName = 'transaction_test';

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

export async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of iterable) items.push(item);
  return items;
}

export function run(transaction: MongoTransaction, command: AnyMongoDmlWireCommand) {
  return collect(transaction.execute<Record<string, unknown>>(command));
}

/** A driver on a client of its own, with what the client sent and the sessions the driver opened. */
export interface ObservedDriver {
  readonly client: MongoClient;
  readonly driver: MongoRuntimeDriver;
  readonly sent: string[];
  readonly openSessions: () => ClientSession[];
  readonly close: () => Promise<void>;
}

export async function observedDriver(url: string): Promise<ObservedDriver> {
  const client = new MongoClient(url, { monitorCommands: true });
  await client.connect();
  const sent: string[] = [];
  client.on('commandStarted', (event: CommandStartedEvent) => sent.push(event.commandName));
  const startSession = vi.spyOn(client, 'startSession');
  const driver = mongoRuntimeDriver.create();
  await driver.connect({ kind: 'mongoClient', client, dbName });
  return {
    client,
    driver,
    sent,
    openSessions: () =>
      startSession.mock.results.map(({ value }) => value).filter((session) => !session.hasEnded),
    close: async () => {
      await driver.close();
      await client.close();
    },
  };
}
