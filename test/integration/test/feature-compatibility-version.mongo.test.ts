/**
 * The runner recognises these refusals only by the text of MongoDB's error. The unit tests use recorded texts, so this file provokes each refusal on a real server: it fails when CI moves to a release of 7.0 that words one differently.
 */

import { MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import { MongoControlDriver } from '@internal/driver-mongo/control';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';
import type { MongoContract } from '@internal/mongo-contract';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { MongoMigrationRunner, serializeMongoOps } from '@internal/target-mongo/control';
import {
  createIndex,
  dataTransform,
  deleteDocuments,
  rawAggregate,
} from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaCollections } from './mongo/prisma-collections';

const contract = {
  target: 'mongo',
  targetFamily: 'mongo',
  profileHash: 'p1',
  requiredCapabilities: [],
  extensions: {},
  meta: {},
  roots: {},
  domain: { namespaces: {} },
  storage: {
    storageHash: 'dest',
    namespaces: {
      unbound: { id: 'unbound', kind: 'mongo-namespace', entries: { collection: {} } },
    },
  },
} as unknown as MongoContract;

const refused: readonly (readonly [use: string, operation: AnyMongoMigrationOperation])[] = [
  [
    'a compound wildcard index',
    createIndex('events', [
      { field: 'tenantId', direction: 1 },
      { field: 'metadata.$**', direction: 1 },
    ]),
  ],
  ['a descending wildcard index', createIndex('events', [{ field: '$**', direction: -1 }])],
  [
    'a partial expiring index on a time-series collection',
    createIndex('readings', [{ field: 'at', direction: 1 }], {
      expireAfterSeconds: 60,
      partialFilterExpression: { 'sensor.kind': 'test' },
    }),
  ],
  [
    'a copy into a time-series collection with $out',
    dataTransform('copy readings', {
      run: () => rawAggregate('readings', [{ $match: {} }, { $out: 'readings' }]),
    }),
  ],
  [
    'a delete of time-series documents by a field other than the metaField',
    deleteDocuments({ collection: 'readings', filter: { value: 5 } }),
  ],
  [
    'a delete in a time-series collection without a metaField',
    deleteDocuments({ collection: 'plainReadings', filter: { value: 5 } }),
  ],
];

describe('a server upgraded from MongoDB 6.0 whose feature compatibility version is still 6.0', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  const adapter = new MongoControlAdapterImpl();
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    client = await new MongoClient(replSet.getUri()).connect();
    await client.db('admin').command({ setFeatureCompatibilityVersion: '6.0', confirm: true });

    const db = client.db('test');
    await createPrismaCollections(db);
    await adapter.initSignature(new MongoControlDriver(db, client), 'app', {
      storageHash: 'origin',
      profileHash: 'p1',
    });
    const reading = { at: new Date(), sensor: { kind: 'test' }, value: 5 };
    await db.createCollection('events');
    await db.createCollection('readings', { timeseries: { timeField: 'at', metaField: 'sensor' } });
    await db.collection('readings').insertOne({ ...reading });
    await db.createCollection('plainReadings', { timeseries: { timeField: 'at' } });
    await db.collection('plainReadings').insertOne({ ...reading });
  }, timeouts.spinUpMongoMemoryServer);

  afterAll(async () => {
    await client?.close();
    await replSet?.stop();
  }, timeouts.spinUpMongoMemoryServer);

  it.each(refused)('refuses %s, and the runner names the setting', async (_use, operation) => {
    const runner = new MongoMigrationRunner(
      adapter.createRunnerDependencies(new MongoControlDriver(client.db('test'), client)),
    );

    const result = await runner.execute({
      plan: {
        targetId: 'mongo',
        operations: JSON.parse(serializeMongoOps([operation])),
        origin: { storageHash: 'origin' },
        destination: { storageHash: 'dest' },
      },
      migrationEdges: [
        buildFabricatedMigrationEdge({
          currentSignatureStorageHash: 'origin',
          destinationStorageHash: 'dest',
          operationCount: 1,
        }),
      ],
      destinationContract: contract,
      policy: { allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'] },
      frameworkComponents: [],
    });

    const failure = result.assertNotOk();
    expect({ message: failure.message, why: failure.why }).toEqual({
      message: expect.stringContaining('MongoDB error'),
      why: expect.stringContaining("the server's feature compatibility version is below 7.0"),
    });
  });
});
