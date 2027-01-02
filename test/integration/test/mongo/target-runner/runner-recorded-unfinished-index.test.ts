import { MongoControlAdapterImpl } from '@internal/adapter-mongo/control';
import { MongoControlDriver } from '@internal/driver-mongo/control';
import { MongoCollection } from '@internal/mongo-contract';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { MongoMigrationRunner, serializeMongoOps } from '@internal/target-mongo/control';
import {
  createCollection,
  createIndex,
  dataTransform,
  rawUpdateMany,
} from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { type Db, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrismaCollections } from '../prisma-collections';
import { contract } from './runner-statements-fixtures';

const DB_NAME = 'recorded_unfinished_index';
const INDEX = 'slug_unique';
const slug = [{ field: 'slug', direction: 1 as const }];

/** Adds 1 to a counter each time it runs. It has no check, so a repeated migration runs it again. */
const countRun = (name: string) =>
  dataTransform(`count-${name}`, {
    run: () => rawUpdateMany('counters', {}, { $inc: { [name]: 1 } }),
  });

interface MigrationOnDisk {
  readonly name: string;
  readonly from: string;
  readonly to: string;
  readonly operations: readonly AnyMongoMigrationOperation[];
}

const first: MigrationOnDisk = {
  name: '001_first',
  from: 'start',
  to: 'first',
  operations: [countRun('first')],
};
const createsIndex: MigrationOnDisk = {
  name: '002_index',
  from: 'first',
  to: 'second',
  operations: [createIndex('posts', slug, { name: INDEX, unique: true })],
};
const createsNone: MigrationOnDisk = { ...createsIndex, operations: [countRun('second')] };

const destinationContract = contract(
  'second',
  {},
  { posts: new MongoCollection({ indexes: [{ name: INDEX, keys: slug, unique: true }] }) },
);

describe('a run that stops while it waits for an index MongoDB is still creating', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  const adapter = new MongoControlAdapterImpl();
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  let db: Db;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      replSet: {
        count: 1,
        storageEngine: 'wiredTiger',
        args: ['--setParameter', 'enableTestCommands=1'],
      },
    });
    client = new MongoClient(replSet.getUri());
    await client.connect();
    db = client.db(DB_NAME);
  }, timeouts.spinUpMongoMemoryServer);

  afterAll(async () => {
    await client?.close();
    await replSet?.stop();
  }, timeouts.spinUpMongoMemoryServer);

  beforeEach(async () => {
    for (const { name } of await db.listCollections().toArray()) await db.dropCollection(name);
    await createPrismaCollections(db);
    await db.collection('counters').insertOne({});
    await adapter.initSignature(new MongoControlDriver(db, client), 'app', {
      storageHash: 'start',
      profileHash: 'p1',
    });
  });

  /** A command whose client is gone goes on waiting on the server, and would create the index in the next test. */
  afterEach(async () => {
    await holdBuilds('off');
    await until(async () => (await waitingClients()) === 0);
  });

  const holdBuilds = (mode: 'alwaysOn' | 'off') =>
    client.db('admin').command({ configureFailPoint: 'hangAfterStartingIndexBuild', mode });

  async function until(condition: () => Promise<boolean>) {
    while (!(await condition())) await new Promise((resolve) => setTimeout(resolve, 20));
  }

  /** Leaves MongoDB creating the index, as an interrupted run does, and resolves once it is listed. */
  async function leaveBuildRunning(slugs: readonly string[]) {
    const posts = db.collection('posts');
    await posts.insertMany(slugs.map((value) => ({ slug: value })));
    await holdBuilds('alwaysOn');
    const ended = posts.createIndex({ slug: 1 }, { name: INDEX, unique: true }).catch(() => '');
    await until(async () =>
      (await posts.listIndexes().toArray()).some(({ name }) => name === INDEX),
    );
    return { ended };
  }

  function run(
    migrations: readonly MigrationOnDisk[],
    using: MongoClient = client,
    onSchemaRead: () => void = () => {},
  ) {
    const dependencies = adapter.createRunnerDependencies(
      new MongoControlDriver(using.db(DB_NAME), using),
    );
    return new MongoMigrationRunner({
      ...dependencies,
      introspectSchema: () => {
        onSchemaRead();
        return dependencies.introspectSchema();
      },
    }).execute({
      plan: {
        targetId: 'mongo',
        origin: migrations[0]?.from === '' ? null : { storageHash: migrations[0]?.from ?? '' },
        destination: { storageHash: 'second' },
        operations: JSON.parse(serializeMongoOps(migrations.flatMap((m) => m.operations))),
      },
      migrationEdges: migrations.map(({ name, from, to, operations }) => ({
        dirName: name,
        migrationHash: `hash-${name}`,
        from,
        to,
        operationCount: operations.length,
      })),
      destinationContract,
      policy: { allowedOperationClasses: ['additive', 'data'] },
      frameworkComponents: [],
      strictVerification: false,
    });
  }

  async function waitingClients(): Promise<number> {
    const waiting = await client
      .db('admin')
      .aggregate([
        { $currentOp: { allUsers: true } },
        { $match: { 'command.createIndexes': 'posts', desc: /^conn/ } },
      ])
      .toArray();
    return waiting.length;
  }

  async function state() {
    const driver = new MongoControlDriver(db, client);
    const { _id, ...counts } = (await db.collection('counters').findOne()) ?? {};
    return {
      signature: (await adapter.readSignature(driver, 'app'))?.storageHash,
      ledger: (await adapter.readLedger(driver, 'app')).map(({ migrationName }) => migrationName),
      counts,
    };
  }

  it.each([
    { point: 'before it skips the operation', second: createsIndex, counts: {} },
    { point: 'at its end', second: createsNone, counts: { second: 1 } },
  ])(
    'leaves the migration before signed when its connection is lost $point, and the next run does not repeat it',
    async ({ second, counts }) => {
      const { ended } = await leaveBuildRunning(['a', 'b']);
      const lost = new MongoClient(replSet.getUri());
      await lost.connect();
      let schemaReads = 0;
      let runEnded = false;
      const stopping = run([first, second], lost, () => {
        schemaReads += 1;
      })
        .then(
          (result) => (result.ok ? 'finished' : 'stopped'),
          () => 'stopped',
        )
        .finally(() => {
          runEnded = true;
        });
      await until(async () => runEnded || schemaReads === 2 || (await waitingClients()) === 2);
      const waited = !runEnded;
      await lost.close(true);

      expect({ waited, outcome: await stopping, ...(await state()) }).toEqual({
        waited: true,
        outcome: 'stopped',
        signature: 'first',
        ledger: ['001_first'],
        counts: { first: 1, ...counts },
      });

      await holdBuilds('off');
      await ended;
      const next = await run([second]);

      expect({ ok: next.ok, ...(await state()) }).toMatchObject({
        ok: true,
        signature: 'second',
        ledger: ['001_first', '002_index'],
        counts: { first: 1 },
      });
    },
  );

  it('signs nothing when its connection is lost on a database without a signature where every operation is done', async () => {
    await db.collection('prisma_signatures').deleteMany({});
    await leaveBuildRunning(['a', 'b']);
    const lost = new MongoClient(replSet.getUri());
    await lost.connect();
    const foundDone = { ...first, from: '', operations: [createCollection('posts')] };
    const stopping = run([foundDone, createsIndex], lost);
    await until(async () => (await waitingClients()) === 2);
    await lost.close(true);
    const failure = (await stopping).assertNotOk();

    expect({ code: failure.code, why: failure.why, ...(await state()) }).toEqual({
      code: 'MIGRATION.EXECUTION_FAILED',
      why: expect.not.stringContaining('is recorded'),
      signature: undefined,
      ledger: [],
      counts: {},
    });
  });

  it('leaves the migration before signed when MongoDB removes the index, and names where the next run starts', async () => {
    await leaveBuildRunning(['a', 'a']);
    const running = run([first, createsIndex]);
    await until(async () => (await waitingClients()) === 2);
    await holdBuilds('off');
    const failure = (await running).assertNotOk();

    expect({ code: failure.code, why: failure.why, ...(await state()) }).toEqual({
      code: 'MIGRATION.EXECUTION_FAILED',
      why: expect.stringContaining(
        'Migration "001_first" finished and is recorded, so the next run starts at migration "002_index".',
      ),
      signature: 'first',
      ledger: ['001_first'],
      counts: { first: 1 },
    });

    await db.collection('posts').deleteOne({ slug: 'a' });
    const next = await run([createsIndex]);

    expect({ ok: next.ok, ...(await state()) }).toEqual({
      ok: true,
      signature: 'second',
      ledger: ['001_first', '002_index'],
      counts: { first: 1 },
    });
  });
});
