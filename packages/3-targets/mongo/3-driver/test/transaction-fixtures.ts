import { createRequire } from 'node:module';
import { dirname } from 'node:path';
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
    instanceOpts: [{ args: ['--setParameter', 'enableTestCommands=1'] }],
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

export async function observedDriver(
  url: string,
  ClientClass: typeof MongoClient = MongoClient,
): Promise<ObservedDriver> {
  const client = new ClientClass(url, { monitorCommands: true });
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

/** Makes the server close the connection instead of answering the next `times` commands with this name. */
export async function loseConnectionOn(client: MongoClient, command: string, times: number) {
  await client.db('admin').command({
    configureFailPoint: 'failCommand',
    mode: { times },
    data: { failCommands: [command], closeConnection: true },
  });
}

/** Makes the server answer the next `times` commands with this name only after `delay` milliseconds. */
export async function delayAnswersTo(
  client: MongoClient,
  command: string,
  times: number,
  delay: number,
) {
  await client.db('admin').command({
    configureFailPoint: 'failCommand',
    mode: { times },
    data: { failCommands: [command], blockConnection: true, blockTimeMS: delay },
  });
}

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
